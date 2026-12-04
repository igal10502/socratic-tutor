"""Courses, PDF upload (F-01) and course-wide search."""

import shutil
import uuid
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from sqlmodel import Session, select

from app.config import get_settings
from app.db import get_session
from app.ingest import jobs
from app.ingest.pipeline import pdf_rel_path
from app.models import Course, Document, utcnow
from app.routers.documents import delete_document_files
from app.routers.schemas import (
    CourseCreate,
    CourseOut,
    CourseUpdate,
    DocumentOut,
    SearchHit,
    UploadRejected,
    UploadResult,
)
from app.tutor.retrieval import search_pages

router = APIRouter(prefix="/courses", tags=["courses"])
SessionDep = Annotated[Session, Depends(get_session)]

CHUNK = 1024 * 1024


def _get_course(session: Session, course_id: int) -> Course:
    course = session.get(Course, course_id)
    if course is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Course not found")
    return course


def _documents(session: Session, course_id: int) -> list[Document]:
    return list(
        session.exec(
            select(Document).where(Document.course_id == course_id).order_by(Document.id)
        ).all()
    )


@router.get("", response_model=list[CourseOut])
def list_courses(session: SessionDep) -> list[CourseOut]:
    courses = session.exec(select(Course)).all()
    out = [CourseOut.build(c, _documents(session, c.id)) for c in courses]
    # Most recently used first, then newest.
    return sorted(out, key=lambda c: c.last_opened_at or c.created_at, reverse=True)


@router.post("", response_model=CourseOut, status_code=status.HTTP_201_CREATED)
def create_course(body: CourseCreate, session: SessionDep) -> CourseOut:
    course = Course(**body.model_dump())
    course.name = course.name.strip()
    session.add(course)
    session.commit()
    session.refresh(course)
    return CourseOut.build(course, [])


@router.get("/{course_id}", response_model=CourseOut)
def get_course(course_id: int, session: SessionDep) -> CourseOut:
    course = _get_course(session, course_id)
    return CourseOut.build(course, _documents(session, course_id))


@router.patch("/{course_id}", response_model=CourseOut)
def update_course(course_id: int, body: CourseUpdate, session: SessionDep) -> CourseOut:
    course = _get_course(session, course_id)
    for key, value in body.model_dump(exclude_unset=True).items():
        setattr(course, key, value)
    session.add(course)
    session.commit()
    session.refresh(course)
    return CourseOut.build(course, _documents(session, course_id))


@router.delete("/{course_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_course(course_id: int, session: SessionDep) -> None:
    course = _get_course(session, course_id)
    for doc in _documents(session, course_id):
        delete_document_files(session, doc)
    session.delete(course)
    session.commit()


@router.get("/{course_id}/documents", response_model=list[DocumentOut])
def list_documents(course_id: int, session: SessionDep) -> list[DocumentOut]:
    _get_course(session, course_id)
    return [DocumentOut.build(d) for d in _documents(session, course_id)]


def _save_upload(upload: UploadFile, dest: Path, max_bytes: int) -> tuple[int, str | None]:
    """Stream to disk; returns (size, rejection reason or None)."""
    size = 0
    with dest.open("wb") as out:
        head = upload.file.read(CHUNK)
        if not head.lstrip()[:5].startswith(b"%PDF-"):
            return 0, "Not a PDF file."
        while head:
            size += len(head)
            if size > max_bytes:
                return size, f"File is larger than {max_bytes // (1024 * 1024)} MB."
            out.write(head)
            head = upload.file.read(CHUNK)
    return size, None


@router.post("/{course_id}/documents", response_model=UploadResult)
def upload_documents(
    course_id: int,
    session: SessionDep,
    files: Annotated[list[UploadFile], File(description="One or more PDF files")],
) -> UploadResult:
    course = _get_course(session, course_id)
    settings = get_settings()
    data_dir = settings.studydesk_data_dir
    tmp_dir, pdf_dir = data_dir / "tmp", data_dir / "pdfs"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    pdf_dir.mkdir(parents=True, exist_ok=True)
    max_bytes = settings.studydesk_max_upload_mb * 1024 * 1024

    created: list[Document] = []
    rejected: list[UploadRejected] = []
    for upload in files:
        filename = Path(upload.filename or "document.pdf").name
        tmp = tmp_dir / f"{uuid.uuid4().hex}.pdf"
        try:
            size, reason = _save_upload(upload, tmp, max_bytes)
        finally:
            upload.file.close()
        if reason:
            tmp.unlink(missing_ok=True)
            rejected.append(UploadRejected(filename=filename, reason=reason))
            continue
        doc = Document(course_id=course.id, filename=filename, path="", size_bytes=size)
        session.add(doc)
        session.commit()
        session.refresh(doc)
        doc.path = pdf_rel_path(doc.id)
        shutil.move(tmp, data_dir / doc.path)
        session.add(doc)
        session.commit()
        session.refresh(doc)
        created.append(doc)

    course.last_opened_at = utcnow()
    session.add(course)
    session.commit()

    for doc in created:
        jobs.enqueue(doc.id)
    for doc in created:
        session.refresh(doc)
    return UploadResult(documents=[DocumentOut.build(d) for d in created], rejected=rejected)


@router.get("/{course_id}/search", response_model=list[SearchHit])
def search_course(
    course_id: int,
    session: SessionDep,
    q: Annotated[str, Query(min_length=1, max_length=200)],
) -> list[SearchHit]:
    _get_course(session, course_id)
    doc_ids = [d.id for d in _documents(session, course_id)]
    hits = search_pages(session, q, document_ids=doc_ids)
    return [SearchHit(document_id=h.document_id, page=h.page, snippet=h.snippet) for h in hits]
