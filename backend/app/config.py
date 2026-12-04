"""Settings loaded from the repo-root .env (never committed; see .env.example)."""

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=REPO_ROOT / ".env", env_file_encoding="utf-8", extra="ignore"
    )

    anthropic_api_key: str = ""
    # D2 default: one model for explanations and grading, changeable in Settings later.
    studydesk_model: str = "claude-opus-5-5"
    # Local data folder (PDFs, page PNGs, figure crops, SQLite db). Git-ignored.
    studydesk_data_dir: Path = REPO_ROOT / "data"
    studydesk_cors_origins: str = "http://localhost:5173"
    # F-01 limits: ~200 pages / 50 MB per file (some slack on pages).
    studydesk_max_upload_mb: int = 50
    studydesk_max_pages: int = 300
    # F-28: page render resolution and thumbnail width.
    studydesk_render_dpi: int = 150
    studydesk_thumb_width: int = 200
    # Run ingest inline instead of on the background worker (tests).
    studydesk_ingest_sync: bool = False

    @property
    def db_path(self) -> Path:
        return self.studydesk_data_dir / "studydesk.db"

    @property
    def prompt_path(self) -> Path:
        return BACKEND_ROOT / "prompts" / "socratic_tutor.md"


@lru_cache
def get_settings() -> Settings:
    return Settings()
