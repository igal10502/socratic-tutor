"""SQLite engine (SQLModel). One file in the data folder."""

from collections.abc import Iterator
from functools import lru_cache

from sqlalchemy import Engine, text
from sqlmodel import Session, SQLModel, create_engine

from app.config import get_settings


@lru_cache
def get_engine() -> Engine:
    settings = get_settings()
    settings.studydesk_data_dir.mkdir(parents=True, exist_ok=True)
    return create_engine(
        f"sqlite:///{settings.db_path.as_posix()}",
        connect_args={"check_same_thread": False},
    )


def init_db() -> None:
    from app import models  # noqa: F401  (registers tables)

    SQLModel.metadata.create_all(get_engine())


def get_session() -> Iterator[Session]:
    with Session(get_engine()) as session:
        yield session


def sqlite_info() -> dict:
    """Ping the DB and report whether FTS5 (needed for search, F-34) is available."""
    with get_engine().connect() as conn:
        version = conn.execute(text("select sqlite_version()")).scalar_one()
        try:
            conn.execute(text("create virtual table if not exists temp._fts5_probe using fts5(x)"))
            conn.execute(text("drop table if exists temp._fts5_probe"))
            fts5 = True
        except Exception:
            fts5 = False
    return {"ok": True, "sqlite_version": version, "fts5": fts5}
