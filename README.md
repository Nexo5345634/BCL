# BCL ANALYTICS

A football video analysis platform for the BCL league.

## Current MVP scope
- Next.js dashboard for match uploads and analysis status.
- FastAPI service for secure upload handling and match metadata.
- PostgreSQL persistence through SQLAlchemy.
- S3-compatible private video storage (Railway bucket).
- Processing is deliberately marked as pending until a real CV worker is configured. No fabricated tracking or statistics are generated.

## Services
- `frontend/`: Next.js web application (Railway root directory: `/frontend`).
- `backend/`: FastAPI API (Railway root directory: `/backend`).

## Required environment variables
Backend:
- `DATABASE_URL` — PostgreSQL connection string.
- `S3_ENDPOINT_URL`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` — private object storage.
- `CORS_ORIGINS` — comma-separated frontend origins.
- `MAX_UPLOAD_MB` — upload size limit (default 2048).

Frontend:
- `NEXT_PUBLIC_API_URL` — public backend URL.

Never commit credentials, real match footage, or player personal data.

## Local development
Backend:
```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```

Frontend:
```bash
cd frontend
npm install
npm run dev
```

## Video-analysis integrity
The first release accepts and stores match video and metadata. It does not claim player tracking, ball tracking, passes, distances, or heatmaps until the CV pipeline has processed the footage and its outputs have been validated. A camera calibration step will be required for pitch-coordinate distances.
