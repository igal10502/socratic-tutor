"""SQLite engine (SQLModel). One file in the data folder."""

from collections.abc import Iterator
from functools import lru_cache

from sqlalchemy import Engine, event, text
from sqlmodel import Session, SQLModel, create_engine

from app.config import get_settings

FTS_DDL = """
create virtual table if not exists page_fts using fts5(
    text,
    document_id unindexed,
    page_number unindexed,
    tokenize = 'unicode61 remove_diacritics 2'
)
"""


@lru_cache
def get_engine() -> Engine:
    settings = get_settings()
    settings.studydesk_data_dir.mkdir(parents=True, exist_ok=True)
    engine = create_engine(
        f"sqlite:///{settings.db_path.as_posix()}",
        connect_args={"check_same_thread": False, "timeout": 30},
    )

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_conn, _record):  # pragma: no cover - trivial
        cur = dbapi_conn.cursor()
        cur.execute("pragma foreign_keys = on")
        cur.execute("pragma journal_mode = wal")  # reader requests while ingest writes
        cur.execute("pragma synchronous = normal")
        cur.close()

    return engine


def init_db() -> None:
    from app import models  # noqa: F401  (registers tables)

    engine = get_engine()
    SQLModel.metadata.create_all(engine)
    with engine.begin() as conn:
        conn.execute(text(FTS_DDL))


def get_session() -> Iterator[Session]:
    with Session(get_engine()) as session:
        yield session


def sqlite_info() -> dict:
    """Ping the DB and report whether FTS5 (needed for search) is available."""
    with get_engine().connect() as conn:
        version = conn.execute(text("select sqlite_version()")).scalar_one()
        try:
            conn.execute(text("create virtual table if not exists temp._fts5_probe using fts5(x)"))
            conn.execute(text("drop table if exists temp._fts5_probe"))
            fts5 = True
        except Exception:
            fts5 = False
    return {"ok": True, "sqlite_version": version, "fts5": fts5}
