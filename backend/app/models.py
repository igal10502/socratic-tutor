"""SQLModel tables (spec section 9). Added phase by phase.

Phase 1: course, document, page (+ the page_fts FTS5 index created in db.py).
File paths are stored relative to the data folder so it can be moved (Settings).
"""

from datetime import UTC, date, datetime
from enum import StrEnum

from sqlmodel import Field, SQLModel

# SQLite reuses the highest deleted rowid without AUTOINCREMENT. Ids appear in
# browser-cached URLs (/documents/{id}/pages/{n}/image), so they must never repeat.
NO_ID_REUSE = {"sqlite_autoincrement": True}


def utcnow() -> datetime:
    return datetime.now(UTC)


class Mode(StrEnum):
    course = "course"
    exam = "exam"
    interview = "interview"
    lab = "lab"
    cram = "cram"


class DocumentKind(StrEnum):
    slides = "slides"
    textbook = "textbook"
    lab = "lab"
    exam = "exam"


class DocumentStatus(StrEnum):
    queued = "queued"
    processing = "processing"  # text + outline extraction, then page rendering
    ready = "ready"
    failed = "failed"


class VisionStatus(StrEnum):
    pending = "pending"  # Phase 2 runs the vision pass
    skipped = "skipped"
    done = "done"
    failed = "failed"


class Course(SQLModel, table=True):
    __table_args__ = NO_ID_REUSE
    id: int | None = Field(default=None, primary_key=True)
    name: str = Field(index=True)
    mode: Mode = Mode.course
    stack: str | None = None
    deadline: date | None = None
    # D4 default: follow the language the user writes in.
    teaching_language: str = "auto"
    created_at: datetime = Field(default_factory=utcnow)
    last_opened_at: datetime | None = None


class Document(SQLModel, table=True):
    __table_args__ = NO_ID_REUSE
    id: int | None = Field(default=None, primary_key=True)
    course_id: int = Field(foreign_key="course.id", index=True, ondelete="CASCADE")
    filename: str
    path: str  # relative to data dir
    size_bytes: int = 0
    page_count: int = 0
    kind: DocumentKind = DocumentKind.slides
    ocr_used: bool = False
    status: DocumentStatus = DocumentStatus.queued
    pages_rendered: int = 0
    pages_failed: int = 0
    error: str | None = None
    # [{"level": 1, "title": "...", "page": 3, "source": "toc" | "heading"}]
    outline_json: str = "[]"
    last_page: int = 1  # F-03 / F-13: reopening returns here
    created_at: datetime = Field(default_factory=utcnow)
    last_opened_at: datetime | None = None


class Page(SQLModel, table=True):
    __table_args__ = NO_ID_REUSE
    id: int | None = Field(default=None, primary_key=True)
    document_id: int = Field(foreign_key="document.id", index=True, ondelete="CASCADE")
    number: int  # 1-based
    text: str = ""
    width: float = 0  # PDF points
    height: float = 0
    image_path: str | None = None  # relative to data dir, F-28
    thumbnail_path: str | None = None
    is_visual_heavy: bool = False
    image_count: int = 0
    drawing_count: int = 0
    vision_status: VisionStatus = VisionStatus.pending
    error: str | None = None
