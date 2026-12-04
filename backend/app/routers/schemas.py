"""Request/response models for the REST API (kept apart from the tables)."""

import json
from datetime import date, datetime

from pydantic import BaseModel, Field

from app.models import Course, Document, DocumentKind, DocumentStatus, Mode, Page


class CourseCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    mode: Mode = Mode.course
    stack: str | None = None
    deadline: date | None = None
    teaching_language: str = "auto"


class CourseUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    mode: Mode | None = None
    stack: str | None = None
    deadline: date | None = None
    teaching_language: str | None = None


class CourseOut(BaseModel):
    id: int
    name: str
    mode: Mode
    stack: str | None
    deadline: date | None
    teaching_language: str
    created_at: datetime
    last_opened_at: datetime | None
    document_count: int = 0
    page_count: int = 0

    @classmethod
    def build(cls, course: Course, documents: list[Document]) -> "CourseOut":
        return cls(
            **course.model_dump(),
            document_count=len(documents),
            page_count=sum(d.page_count for d in documents),
        )


class OutlineItem(BaseModel):
    level: int
    title: str
    page: int
    source: str


class DocumentOut(BaseModel):
    id: int
    course_id: int
    filename: str
    size_bytes: int
    page_count: int
    kind: DocumentKind
    status: DocumentStatus
    pages_rendered: int
    pages_failed: int
    error: str | None
    last_page: int
    outline: list[OutlineItem]
    created_at: datetime
    last_opened_at: datetime | None

    @classmethod
    def build(cls, doc: Document) -> "DocumentOut":
        data = doc.model_dump(exclude={"outline_json", "path", "ocr_used"})
        return cls(**data, outline=json.loads(doc.outline_json or "[]"))


class DocumentUpdate(BaseModel):
    last_page: int | None = Field(default=None, ge=1)
    kind: DocumentKind | None = None


class UploadRejected(BaseModel):
    filename: str
    reason: str


class UploadResult(BaseModel):
    documents: list[DocumentOut]
    rejected: list[UploadRejected]


def _page_urls(page: Page) -> dict:
    base = f"/documents/{page.document_id}/pages/{page.number}"
    return {
        "image_url": f"{base}/image" if page.image_path else None,
        "thumbnail_url": f"{base}/thumbnail" if page.thumbnail_path else None,
    }


class PageSummary(BaseModel):
    number: int
    width: float
    height: float
    is_visual_heavy: bool
    image_url: str | None
    thumbnail_url: str | None
    error: str | None

    @classmethod
    def build(cls, page: Page) -> "PageSummary":
        return cls(
            number=page.number,
            width=page.width,
            height=page.height,
            is_visual_heavy=page.is_visual_heavy,
            error=page.error,
            **_page_urls(page),
        )


class PageOut(PageSummary):
    text: str
    image_count: int
    drawing_count: int
    vision_status: str

    @classmethod
    def build(cls, page: Page) -> "PageOut":
        return cls(
            number=page.number,
            width=page.width,
            height=page.height,
            is_visual_heavy=page.is_visual_heavy,
            error=page.error,
            text=page.text,
            image_count=page.image_count,
            drawing_count=page.drawing_count,
            vision_status=page.vision_status,
            **_page_urls(page),
        )


class SearchHit(BaseModel):
    document_id: int
    page: int
    snippet: str  # highlights wrapped in \u0002 ... \u0003
