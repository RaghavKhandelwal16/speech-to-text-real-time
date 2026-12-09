from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from app.config import settings
from app.database import SessionLocal, init_db
from app.routers import stt, transcriptions, tts
from app.services.stt_service import stt_service

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger(__name__)

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    logger.info("Database initialized (%s).", settings.db_backend)
    if settings.preload_models:
        try:
            stt_service.warmup()
            logger.info("Preloaded STT model '%s'.", settings.whisper_model)
        except Exception as exc:
            logger.warning("Model warmup failed (will lazy-load on first request): %s", exc)
    yield


app = FastAPI(
    title=settings.app_name,
    version="1.0.0",
    description="Real-time Multilingual Speech-to-Text, Transcription CRUD Dashboard, and Open-Source Text-to-Speech",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-TTS-Voice"],
)

app.include_router(transcriptions.router)
app.include_router(stt.router)
app.include_router(tts.router)


@app.get("/api/health")
def health_check() -> dict:
    db_ok = True
    try:
        with SessionLocal() as db:
            db.execute(text("SELECT 1"))
    except Exception:
        db_ok = False

    return {
        "status": "ok" if db_ok else "degraded",
        "app": settings.app_name,
        "database": settings.db_backend,
        "database_connected": db_ok,
        "stt_default_model": settings.whisper_model,
        "stt_model_loaded": stt_service.is_loaded(),
        "gemini_live_configured": bool(settings.gemini_api_key.strip()),
        "tts_engines": ["piper (open-source ONNX)", "edge-tts (multilingual neural)"],
    }


# Serve built frontend SPA when available (production / single-server local run)
if STATIC_DIR.exists() and (STATIC_DIR / "index.html").exists():
    assets_dir = STATIC_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        candidate = STATIC_DIR / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(STATIC_DIR / "index.html"))
