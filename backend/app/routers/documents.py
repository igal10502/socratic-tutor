"""Documents, pages, page images (F-02, F-03, F-13 documents, F-28)."""

import shutil
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import FileResponse
from sqlalchemy import text
from sqlmodel import Session, select

from app.config import get_settings
from app.db import get_session
from app.models import Course, Document, Page, utcnow
from app.routers.schemas import (
    DocumentOut,
    DocumentUpdate,
    PageOut,
    PageSummary,
    SearchHit,
)
from app.tutor.retrieval import search_pages

router = APIRouter(prefix="/documents", tags=["documents"])
SessionDep = Annotated[Session, Depends(get_session)]

# Page images never change for a given render; let the browser cache them briefly.
IMAGE_CACHE = {"Cache-Control": "private, max-age=3600"}


def _get_document(session: Session, doc_id: int) -> Document:
    doc = session.get(Document, doc_id)
    if doc is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Document not found")
    return doc


def _get_page(session: Session, doc_id: int, number: int) -> Page:
    page = session.exec(
        select(Page).where(Page.document_id == doc_id, Page.number == number)
    ).first()
    if page is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Page not found")
    return page


def delete_document_files(session: Session, doc: Document) -> None:
    data_dir = get_settings().studydesk_data_dir
    if doc.path:
        (data_dir / doc.path).unlink(missing_ok=True)
    for folder in ("pages", "thumbs"):
        shutil.rmtree(data_dir / folder / str(doc.id), ignore_errors=True)
    session.connection().execute(text("delete from page_fts where document_id = :d"), {"d": doc.id})


@router.get("/{doc_id}", response_model=DocumentOut)
def get_document(doc_id: int, session: SessionDep) -> DocumentOut:
    return DocumentOut.build(_get_document(session, doc_id))


@router.patch("/{doc_id}", response_model=DocumentOut)
def update_document(doc_id: int, body: DocumentUpdate, session: SessionDep) -> DocumentOut:
    doc = _get_document(session, doc_id)
    if body.last_page is not None:
        doc.last_page = min(body.last_page, max(doc.page_count, 1))
        doc.last_opened_at = utcnow()
        course = session.get(Course, doc.course_id)
        if course:
            course.last_opened_at = doc.last_opened_at
            session.add(course)
    if body.kind is not None:
        doc.kind = body.kind
    session.add(doc)
    session.commit()
    session.refresh(doc)
    return DocumentOut.build(doc)


@router.delete("/{doc_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_document(doc_id: int, session: SessionDep) -> None:
    doc = _get_document(session, doc_id)
    delete_document_files(session, doc)
    session.delete(doc)
    session.commit()


@router.get("/{doc_id}/file")
def get_document_file(doc_id: int, session: SessionDep) -> FileResponse:
    doc = _get_document(session, doc_id)
    path = get_settings().studydesk_data_dir / doc.path
    if not doc.path or not path.exists():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "PDF file missing")
    return FileResponse(
        path,
        media_type="application/pdf",
        filename=doc.filename,
        content_disposition_type="inline",
    )


@router.get("/{doc_id}/pages", response_model=list[PageSummary])
def list_pages(doc_id: int, session: SessionDep) -> list[PageSummary]:
    _get_document(session, doc_id)
    pages = session.exec(select(Page).where(Page.document_id == doc_id).order_by(Page.number)).all()
    return [PageSummary.build(p) for p in pages]


@router.get("/{doc_id}/pages/{number}", response_model=PageOut)
def get_page(doc_id: int, number: int, session: SessionDep) -> PageOut:
    _get_document(session, doc_id)
    return PageOut.build(_get_page(session, doc_id, number))


def _page_file(session: Session, doc_id: int, number: int, attr: str) -> FileResponse:
    page = _get_page(session, doc_id, number)
    rel = getattr(page, attr)
    path = get_settings().studydesk_data_dir / rel if rel else None
    if path is None or not path.exists():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Page image not rendered yet")
    return FileResponse(path, media_type="image/png", headers=IMAGE_CACHE)


@router.get("/{doc_id}/pages/{number}/image")
def get_page_image(doc_id: int, number: int, session: SessionDep) -> FileResponse:
    return _page_file(session, doc_id, number, "image_path")


@router.get("/{doc_id}/pages/{number}/thumbnail")
def get_page_thumbnail(doc_id: int, number: int, session: SessionDep) -> FileResponse:
    return _page_file(session, doc_id, number, "thumbnail_path")


@router.get("/{doc_id}/search", response_model=list[SearchHit])
def search_document(
    doc_id: int,
    session: SessionDep,
    q: Annotated[str, Query(min_length=1, max_length=200)],
) -> list[SearchHit]:
    _get_document(session, doc_id)
    hits = search_pages(session, q, document_ids=[doc_id])
    return [SearchHit(document_id=h.document_id, page=h.page, snippet=h.snippet) for h in hits]
