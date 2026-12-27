from __future__ import annotations

import os
import uuid
from datetime import datetime
from typing import Optional

import boto3
from botocore.config import Config
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

DATABASE_URL = os.getenv("DATABASE_URL", "")
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql+psycopg://", 1)
elif DATABASE_URL.startswith("postgresql://"):
    DATABASE_URL = DATABASE_URL.replace("postgresql://", "postgresql+psycopg://", 1)
MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "2048"))
ALLOWED_EXTENSIONS = {".mp4", ".mov", ".m4v", ".avi"}

app = FastAPI(title="BCL ANALYTICS API", version="0.2.0")
origins = [x.strip() for x in os.getenv("CORS_ORIGINS", "*").split(",") if x.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=False,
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
        "s3", endpoint_url=endpoint, aws_access_key_id=access,
        aws_secret_access_key=secret, region_name=os.getenv("S3_REGION", "auto"),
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
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS teams (
                id UUID PRIMARY KEY,
                name TEXT NOT NULL UNIQUE,
                short_name TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS players (
                id UUID PRIMARY KEY,
                name TEXT NOT NULL,
                team_id UUID REFERENCES teams(id) ON DELETE SET NULL,
                position TEXT,
                shirt_number INTEGER CHECK (shirt_number IS NULL OR (shirt_number >= 1 AND shirt_number <= 99)),
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))

        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS var_incidents (
                id UUID PRIMARY KEY,
                match_id UUID REFERENCES matches(id) ON DELETE CASCADE,
                minute TEXT NOT NULL,
                incident_type TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                decision TEXT NOT NULL DEFAULT 'Pending review',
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


class TeamCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    short_name: Optional[str] = Field(default=None, max_length=24)


class TeamOut(BaseModel):
    id: str
    name: str
    short_name: Optional[str] = None
    created_at: datetime


class PlayerCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    team_id: Optional[str] = None
    position: Optional[str] = Field(default=None, max_length=40)
    shirt_number: Optional[int] = Field(default=None, ge=1, le=99)


class PlayerOut(BaseModel):
    id: str
    name: str
    team_id: Optional[str] = None
    position: Optional[str] = None
    shirt_number: Optional[int] = None
    created_at: datetime

class VarIncidentCreate(BaseModel):
    match_id: Optional[str] = None
    minute: str = Field(min_length=1, max_length=20)
    incident_type: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=4000)
    decision: str = Field(default="Pending review", max_length=80)


class VarIncidentOut(BaseModel):
    id: str
    match_id: Optional[str] = None
    minute: str
    incident_type: str
    description: str
    decision: str
    created_at: datetime



def require_database():
    if not engine:
        raise HTTPException(503, "DATABASE_URL is not configured.")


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
    require_database()
    with engine.connect() as conn:
        rows = conn.execute(text("""
            SELECT id::text, title, home_team, away_team, played_at, status, created_at
            FROM matches ORDER BY created_at DESC LIMIT 100
        """)).mappings().all()
    return [dict(row) for row in rows]


@app.get("/api/matches/{match_id}/playback")
def get_match_playback(match_id: str):
    require_database()
    try:
        match_uuid = str(uuid.UUID(match_id))
    except ValueError as exc:
        raise HTTPException(422, "Invalid match ID.") from exc
    with engine.connect() as conn:
        row = conn.execute(
            text("SELECT video_key FROM matches WHERE id = :id"),
            {"id": match_uuid},
        ).mappings().first()
    if not row:
        raise HTTPException(404, "Match not found.")
    client, bucket = storage_client()
    try:
        playback_url = client.generate_presigned_url(
            "get_object",
            Params={"Bucket": bucket, "Key": row["video_key"]},
            ExpiresIn=3600,
        )
    except Exception as exc:
        raise HTTPException(502, "Could not prepare secure match playback.") from exc
    return {"url": playback_url, "expires_in": 3600}


@app.post("/api/matches/upload", response_model=MatchOut)
async def upload_match(
    title: str = Form(...), home_team: str = Form(...), away_team: str = Form(...),
    played_at: Optional[datetime] = Form(None), video: UploadFile = File(...),
):
    require_database()
    filename = video.filename or "match-video.mp4"
    suffix = os.path.splitext(filename.lower())[1]
    if suffix not in ALLOWED_EXTENSIONS:
        raise HTTPException(415, "Upload an MP4, MOV, M4V or AVI video.")
    if not title.strip() or not home_team.strip() or not away_team.strip():
        raise HTTPException(422, "Match title and both team names are required.")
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
            Bucket=bucket, Key=key, Body=body,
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


@app.get("/api/teams", response_model=list[TeamOut])
def list_teams():
    require_database()
    with engine.connect() as conn:
        rows = conn.execute(text("""
            SELECT id::text, name, short_name, created_at FROM teams ORDER BY name
        """)).mappings().all()
    return [dict(row) for row in rows]


@app.post("/api/teams", response_model=TeamOut, status_code=201)
def create_team(team: TeamCreate):
    require_database()
    name = team.name.strip()
    if not name:
        raise HTTPException(422, "Team name cannot be empty.")
    try:
        with engine.begin() as conn:
            row = conn.execute(text("""
                INSERT INTO teams (id, name, short_name)
                VALUES (:id, :name, :short_name)
                RETURNING id::text, name, short_name, created_at
            """), {"id": str(uuid.uuid4()), "name": name, "short_name": team.short_name.strip() if team.short_name else None}).mappings().one()
        return dict(row)
    except IntegrityError as exc:
        raise HTTPException(409, "A team with that name already exists.") from exc


@app.get("/api/players", response_model=list[PlayerOut])
def list_players():
    require_database()
    with engine.connect() as conn:
        rows = conn.execute(text("""
            SELECT id::text, name, team_id::text, position, shirt_number, created_at
            FROM players ORDER BY name
        """)).mappings().all()
    return [dict(row) for row in rows]


@app.post("/api/players", response_model=PlayerOut, status_code=201)
def create_player(player: PlayerCreate):
    require_database()
    name = player.name.strip()
    if not name:
        raise HTTPException(422, "Player name cannot be empty.")
    team_id = None
    if player.team_id:
        try:
            team_id = str(uuid.UUID(player.team_id))
        except ValueError as exc:
            raise HTTPException(422, "Select a valid team.") from exc
        with engine.connect() as conn:
            exists = conn.execute(text("SELECT 1 FROM teams WHERE id = :id"), {"id": team_id}).first()
        if not exists:
            raise HTTPException(404, "The selected team does not exist.")
    with engine.begin() as conn:
        row = conn.execute(text("""
            INSERT INTO players (id, name, team_id, position, shirt_number)
            VALUES (:id, :name, :team_id, :position, :shirt_number)
            RETURNING id::text, name, team_id::text, position, shirt_number, created_at
        """), {
            "id": str(uuid.uuid4()), "name": name, "team_id": team_id,
            "position": player.position.strip() if player.position else None,
            "shirt_number": player.shirt_number,
        }).mappings().one()
    return dict(row)


@app.get("/api/var/incidents", response_model=list[VarIncidentOut])
def list_var_incidents(match_id: Optional[str] = None):
    require_database()
    params = {}
    where = ""
    if match_id:
        try:
            params["match_id"] = str(uuid.UUID(match_id))
        except ValueError as exc:
            raise HTTPException(422, "Invalid match ID.") from exc
        where = "WHERE match_id = :match_id"
    with engine.connect() as conn:
        rows = conn.execute(text(f"""
            SELECT id::text, match_id::text, minute, incident_type, description, decision, created_at
            FROM var_incidents {where} ORDER BY created_at DESC LIMIT 500
        """), params).mappings().all()
    return [dict(row) for row in rows]


@app.post("/api/var/incidents", response_model=VarIncidentOut, status_code=201)
def create_var_incident(item: VarIncidentCreate):
    require_database()
    match_id = None
    if item.match_id:
        try:
            match_id = str(uuid.UUID(item.match_id))
        except ValueError as exc:
            raise HTTPException(422, "Invalid match ID.") from exc
        with engine.connect() as conn:
            exists = conn.execute(text("SELECT 1 FROM matches WHERE id = :id"), {"id": match_id}).first()
        if not exists:
            raise HTTPException(404, "Match not found.")
    with engine.begin() as conn:
        row = conn.execute(text("""
            INSERT INTO var_incidents (id, match_id, minute, incident_type, description, decision)
            VALUES (:id, :match_id, :minute, :incident_type, :description, :decision)
            RETURNING id::text, match_id::text, minute, incident_type, description, decision, created_at
        """), {
            "id": str(uuid.uuid4()), "match_id": match_id, "minute": item.minute.strip(),
            "incident_type": item.incident_type.strip(), "description": item.description.strip(),
            "decision": item.decision.strip(),
        }).mappings().one()
    return dict(row)


@app.get("/api/analysis/capabilities")
def analysis_capabilities():
    return {
        "video_upload": True,
        "private_storage": bool(all(os.getenv(k) for k in ("S3_ENDPOINT_URL", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"))),
        "computer_vision_worker": False,
        "player_tracking": "not_available",
        "ball_tracking": "not_available",
        "event_detection": "not_available",
        "note": "Tracking and match statistics are not reported until a validated computer-vision worker is connected."
    }
