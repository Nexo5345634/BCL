from __future__ import annotations

import os
import uuid
from datetime import datetime, timezone
from typing import Optional

import boto3
from botocore.config import Config
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy import create_engine, text
from sqlalchemy.exc import SQLAlchemyError

DATABASE_URL = os.getenv("DATABASE_URL", "")
MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "2048"))
ALLOWED_EXTENSIONS = {".mp4", ".mov", ".m4v", ".avi"}

app = FastAPI(title="BCL ANALYTICS API", version="0.1.0")

origins = [x.strip() for x in os.getenv("CORS_ORIGINS", "*").split(",") if x.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

engine = create_engine(DATABASE_URL, pool_pre_ping=True) if DATABASE_URL else None


def storage_client():
    endpoint = os.getenv("S3_ENDPOINT_URL")
    bucket = os.getenv("S3_BUCKET")
    access = os.getenv("S3_ACCESS_KEY_ID")
    secret = os.getenv("S3_SECRET_ACCESS_KEY")
    if not all([endpoint, bucket, access, secret]):
        raise HTTPException(503, "Private video storage is not configured yet.")
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=access,
        aws_secret_access_key=secret,
        region_name=os.getenv("S3_REGION", "auto"),
        config=Config(signature_version="s3v4"),
    ), bucket


def ensure_schema():
    if not engine:
        return
    with engine.begin() as conn:
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS matches (
                id UUID PRIMARY KEY,
                title TEXT NOT NULL,
                home_team TEXT NOT NULL,
                away_team TEXT NOT NULL,
                played_at TIMESTAMPTZ,
                video_key TEXT NOT NULL,
                original_filename TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'uploaded',
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))


@app.on_event("startup")
def startup():
    if engine:
        ensure_schema()


class MatchOut(BaseModel):
    id: str
    title: str
    home_team: str
    away_team: str
    played_at: Optional[datetime] = None
    status: str
    created_at: datetime


@app.get("/health")
def health():
    database = "not_configured"
    if engine:
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            database = "connected"
        except SQLAlchemyError:
            database = "unavailable"
    return {"ok": True, "service": "BCL ANALYTICS API", "database": database}


@app.get("/api/matches", response_model=list[MatchOut])
def list_matches():
    if not engine:
        raise HTTPException(503, "DATABASE_URL is not configured.")
    with engine.connect() as conn:
        rows = conn.execute(text("""
            SELECT id::text, title, home_team, away_team, played_at, status, created_at
            FROM matches ORDER BY created_at DESC LIMIT 100
        """)).mappings().all()
    return [dict(row) for row in rows]


@app.post("/api/matches/upload", response_model=MatchOut)
async def upload_match(
    title: str = Form(...),
    home_team: str = Form(...),
    away_team: str = Form(...),
    played_at: Optional[datetime] = Form(None),
    video: UploadFile = File(...),
):
    if not engine:
        raise HTTPException(503, "Database is not configured.")
    filename = video.filename or "match-video.mp4"
    suffix = os.path.splitext(filename.lower())[1]
    if suffix not in ALLOWED_EXTENSIONS:
        raise HTTPException(415, "Upload an MP4, MOV, M4V or AVI video.")
    match_id = uuid.uuid4()
    key = f"matches/{match_id}/{uuid.uuid4()}{suffix}"
    client, bucket = storage_client()
    try:
        body = await video.read()
        if not body:
            raise HTTPException(400, "The uploaded video is empty.")
        if len(body) > MAX_UPLOAD_MB * 1024 * 1024:
            raise HTTPException(413, f"Video exceeds the {MAX_UPLOAD_MB} MB upload limit.")
        client.put_object(
            Bucket=bucket,
            Key=key,
            Body=body,
            ContentType=video.content_type or "application/octet-stream",
            Metadata={"match-id": str(match_id)},
        )
        with engine.begin() as conn:
            row = conn.execute(text("""
                INSERT INTO matches (id, title, home_team, away_team, played_at, video_key, original_filename, status)
                VALUES (:id, :title, :home, :away, :played, :key, :filename, 'uploaded')
                RETURNING id::text, title, home_team, away_team, played_at, status, created_at
            """), {
                "id": str(match_id), "title": title.strip(), "home": home_team.strip(),
                "away": away_team.strip(), "played": played_at, "key": key, "filename": filename,
            }).mappings().one()
        return dict(row)
    except HTTPException:
        raise
    except Exception as exc:
        try:
            client.delete_object(Bucket=bucket, Key=key)
        except Exception:
            pass
        raise HTTPException(500, "Upload could not be saved. Check the API logs.") from exc
    finally:
        await video.close()


@app.get("/api/analysis/capabilities")
def analysis_capabilities():
    return {
        "video_upload": True,
        "private_storage": bool(os.getenv("S3_BUCKET")),
        "computer_vision_worker": False,
        "player_tracking": "not_available",
        "ball_tracking": "not_available",
        "event_detection": "not_available",
        "note": "Tracking and match statistics are not reported until a validated CV worker is connected."
    }
