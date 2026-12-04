from fastapi import APIRouter

from app import __version__
from app.config import get_settings
from app.db import sqlite_info
from app.tutor.prompts import load_system_prompt

router = APIRouter(tags=["health"])


@router.get("/health")
def health() -> dict:
    settings = get_settings()
    try:
        prompt_chars = len(load_system_prompt())
    except OSError:
        prompt_chars = 0
    return {
        "status": "ok",
        "version": __version__,
        "db": sqlite_info(),
        "tutor_prompt_loaded": prompt_chars > 0,
        "model": settings.studydesk_model,
        # Never echo the key; only whether one is configured (D3: reader works without it).
        "api_key_configured": bool(settings.anthropic_api_key),
    }
