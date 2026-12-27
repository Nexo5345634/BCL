from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import uuid
from datetime import datetime
from typing import Optional

import boto3
from botocore.config import Config
from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from .vision import analyse_video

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
            CREATE TABLE IF NOT EXISTS match_analysis_jobs (
                id UUID PRIMARY KEY,
                match_id UUID NOT NULL UNIQUE REFERENCES matches(id) ON DELETE CASCADE,
                status TEXT NOT NULL DEFAULT 'queued',
                stage TEXT NOT NULL DEFAULT 'queued',
                metadata JSONB,
                frame_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
                error TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        """))

        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS match_tracking_results (
                match_id UUID PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
                result JSONB NOT NULL,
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



def update_analysis_job(match_id: str, status: str, stage: str, metadata=None, frame_keys=None, error=None):
    with engine.begin() as conn:
        conn.execute(text("""
            UPDATE match_analysis_jobs
            SET status = :status, stage = :stage,
                metadata = COALESCE(CAST(:metadata AS jsonb), metadata),
                frame_keys = COALESCE(CAST(:frame_keys AS jsonb), frame_keys),
                error = :error, updated_at = NOW()
            WHERE match_id = :match_id
        """), {
            "match_id": match_id, "status": status, "stage": stage,
            "metadata": json.dumps(metadata) if metadata is not None else None,
            "frame_keys": json.dumps(frame_keys) if frame_keys is not None else None,
            "error": error,
        })


def inspect_match_video(match_id: str):
    """Extract real file metadata and representative frames; this is not CV tracking."""
    workdir = tempfile.mkdtemp(prefix="bcl-analysis-")
    try:
        update_analysis_job(match_id, "processing", "downloading")
        with engine.connect() as conn:
            match = conn.execute(text("""
                SELECT video_key, original_filename FROM matches WHERE id = :id
            """), {"id": match_id}).mappings().first()
        if not match:
            raise RuntimeError("Match record no longer exists.")
        client, bucket = storage_client()
        source_path = os.path.join(workdir, "source-video")
        client.download_file(bucket, match["video_key"], source_path)

        update_analysis_job(match_id, "processing", "reading_video_metadata")
        probe = subprocess.run(
            ["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", source_path],
            check=True, capture_output=True, text=True, timeout=180,
        )
        raw = json.loads(probe.stdout)
        video_stream = next((s for s in raw.get("streams", []) if s.get("codec_type") == "video"), None)
        if not video_stream:
            raise RuntimeError("No video stream was found in this file.")
        duration = float(raw.get("format", {}).get("duration") or 0)
        metadata = {
            "filename": match["original_filename"],
            "duration_seconds": round(duration, 3),
            "duration_label": f"{int(duration // 60)}:{int(duration % 60):02d}",
            "width": int(video_stream.get("width") or 0),
            "height": int(video_stream.get("height") or 0),
            "frame_rate": video_stream.get("avg_frame_rate") or video_stream.get("r_frame_rate"),
            "video_codec": video_stream.get("codec_name"),
            "audio_present": any(s.get("codec_type") == "audio" for s in raw.get("streams", [])),
            "container": raw.get("format", {}).get("format_name"),
            "file_size_bytes": int(raw.get("format", {}).get("size") or os.path.getsize(source_path)),
        }
        update_analysis_job(match_id, "processing", "extracting_keyframes", metadata=metadata)
        frame_keys = []
        timestamps = sorted(set([0.0, round(duration * 0.5, 3), max(0.0, duration - 1.0)]))
        for index, timestamp in enumerate(timestamps):
            if duration and timestamp >= duration:
                continue
            frame_path = os.path.join(workdir, f"frame-{index}.jpg")
            subprocess.run(
                ["ffmpeg", "-hide_banner", "-loglevel", "error", "-ss", str(timestamp),
                 "-i", source_path, "-frames:v", "1", "-q:v", "3", "-y", frame_path],
                check=True, capture_output=True, timeout=120,
            )
            if os.path.exists(frame_path) and os.path.getsize(frame_path) > 0:
                key = f"analysis/{match_id}/frames/frame-{index}.jpg"
                client.upload_file(frame_path, bucket, key, ExtraArgs={"ContentType": "image/jpeg"})
                frame_keys.append(key)
        update_analysis_job(match_id, "processing", "detecting_players_and_ball",
                            metadata=metadata, frame_keys=frame_keys)
        tracking = analyse_video(
            source_path,
            sample_seconds=float(os.getenv("BCL_TRACKING_SAMPLE_SECONDS", "0.2")),
            max_frames=int(os.getenv("BCL_TRACKING_MAX_FRAMES", "2400")),
        )
        with engine.begin() as conn:
            conn.execute(text("""
                INSERT INTO match_tracking_results (match_id, result)
                VALUES (:match_id, CAST(:result AS jsonb))
                ON CONFLICT (match_id) DO UPDATE
                SET result = EXCLUDED.result, created_at = NOW()
            """), {"match_id": match_id, "result": json.dumps(tracking)})
        update_analysis_job(match_id, "completed", "player_ball_tracking_complete",
                            metadata=metadata, frame_keys=frame_keys)
    except Exception as exc:
        update_analysis_job(match_id, "failed", "failed", error=str(exc)[:1000])
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


@app.post("/api/matches/{match_id}/analysis/process", status_code=202)
def start_match_analysis(match_id: str, background_tasks: BackgroundTasks):
    require_database()
    try:
        match_uuid = str(uuid.UUID(match_id))
    except ValueError as exc:
        raise HTTPException(422, "Invalid match ID.") from exc
    with engine.begin() as conn:
        exists = conn.execute(text("SELECT 1 FROM matches WHERE id = :id"), {"id": match_uuid}).first()
        if not exists:
            raise HTTPException(404, "Match not found.")
        current = conn.execute(text("""
            SELECT status FROM match_analysis_jobs WHERE match_id = :id
        """), {"id": match_uuid}).first()
        if current and current[0] == "processing":
            raise HTTPException(409, "This match is already being inspected.")
        conn.execute(text("""
            INSERT INTO match_analysis_jobs (id, match_id, status, stage, error, metadata, frame_keys)
            VALUES (:id, :match_id, 'queued', 'queued', NULL, NULL, '[]'::jsonb)
            ON CONFLICT (match_id) DO UPDATE SET
                status = 'queued', stage = 'queued', error = NULL,
                metadata = NULL, frame_keys = '[]'::jsonb, updated_at = NOW()
        """), {"id": str(uuid.uuid4()), "match_id": match_uuid})
    background_tasks.add_task(inspect_match_video, match_uuid)
    return {"match_id": match_uuid, "status": "queued",
            "message": "Video analysis queued. It will inspect the file and run YOLO player/ball detection with visual track IDs."}


@app.get("/api/matches/{match_id}/analysis")
def get_match_analysis(match_id: str):
    require_database()
    try:
        match_uuid = str(uuid.UUID(match_id))
    except ValueError as exc:
        raise HTTPException(422, "Invalid match ID.") from exc
    with engine.connect() as conn:
        row = conn.execute(text("""
            SELECT status, stage, metadata, frame_keys, error, created_at, updated_at
            FROM match_analysis_jobs WHERE match_id = :id
        """), {"id": match_uuid}).mappings().first()
        tracking_row = conn.execute(text("""
            SELECT result - 'frames' AS summary FROM match_tracking_results WHERE match_id = :id
        """), {"id": match_uuid}).mappings().first()
    if not row:
        return {"match_id": match_uuid, "status": "not_started", "stage": "not_started",
                "metadata": None, "frames": [], "tracking": None, "error": None}
    frame_urls = []
    if row["frame_keys"]:
        client, bucket = storage_client()
        for key in row["frame_keys"]:
            frame_urls.append({"url": client.generate_presigned_url(
                "get_object", Params={"Bucket": bucket, "Key": key}, ExpiresIn=3600
            )})
    return {"match_id": match_uuid, "status": row["status"], "stage": row["stage"],
            "metadata": row["metadata"], "frames": frame_urls,
            "tracking": tracking_row["summary"] if tracking_row else None, "error": row["error"],
            "created_at": row["created_at"], "updated_at": row["updated_at"]}


@app.get("/api/analysis/capabilities")
def analysis_capabilities():
    return {
        "video_upload": True,
        "private_storage": bool(all(os.getenv(k) for k in ("S3_ENDPOINT_URL", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"))),
        "video_inspection": shutil.which("ffprobe") is not None and shutil.which("ffmpeg") is not None,
        "computer_vision_worker": os.path.exists(os.getenv("BCL_YOLO_MODEL", "/models/yolov8n.onnx")),
        "player_tracking": "YOLOv8 plus Roblox motion/shape fallback and anonymous visual tracks",
        "ball_tracking": "YOLO sports-ball plus circular-object heuristic (Roblox-specific; validate false positives)",
        "event_detection": "not_available",
        "note": "Roblox avatars and the larger ball use motion/shape heuristics alongside YOLO. Results are anonymous image-space tracks and can contain false positives; review the footage before treating event statistics or VAR decisions as fact."
    }


@app.get("/api/matches/{match_id}/tracking")
def get_match_tracking(match_id: str):
    require_database()
    try:
        match_uuid = str(uuid.UUID(match_id))
    except ValueError as exc:
        raise HTTPException(422, "Invalid match ID.") from exc
    with engine.connect() as conn:
        row = conn.execute(text("""
            SELECT result FROM match_tracking_results WHERE match_id = :id
        """), {"id": match_uuid}).mappings().first()
    if not row:
        raise HTTPException(404, "Tracking results are not ready for this match.")
    return row["result"]
