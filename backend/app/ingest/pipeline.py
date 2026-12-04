"""PDF ingest (F-02, F-28): text per page, outline, page PNGs, thumbnails.

Two passes so the document is usable early:
  1. text + outline + FTS index for every page (fast);
  2. render every page to PNG at ~150 DPI plus a thumbnail (slower).
A page that fails is recorded on its row; it never fails the whole document.
The rendered page is the source of truth for visuals (spec section 6): vector
diagrams only exist in the render, not as embedded images.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass
from pathlib import Path

import pymupdf
from sqlalchemy import delete, text
from sqlmodel import Session, select

from app.config import get_settings
from app.db import get_engine
from app.models import Document, DocumentKind, DocumentStatus, Page

log = logging.getLogger(__name__)

# Below this many characters of extractable text a page counts as visual-heavy.
VISUAL_TEXT_CHARS = 300
VISUAL_IMAGE_AREA = 0.20  # share of the page covered by embedded images
VISUAL_DRAWINGS = 25  # vector items: diagrams, charts, table rules
MAX_TITLE_CHARS = 120


def pdf_rel_path(doc_id: int) -> str:
    return f"pdfs/{doc_id}.pdf"


def page_image_rel_path(doc_id: int, number: int) -> str:
    return f"pages/{doc_id}/{number:04d}.png"


def thumb_rel_path(doc_id: int, number: int) -> str:
    return f"thumbs/{doc_id}/{number:04d}.png"


@dataclass
class PageInfo:
    number: int
    text: str
    width: float
    height: float
    image_count: int
    drawing_count: int
    is_visual_heavy: bool
    title: str | None
    error: str | None = None


def guess_kind_from_name(filename: str) -> DocumentKind | None:
    # Letter boundaries (not \b) so "lab3" and "hw2" match but "syllabus" doesn't.
    name = filename.lower()
    if re.search(r"(?<![a-z])(labs?|assignment|homework|hw|exercise|ex|targil)(?![a-z])", name):
        return DocumentKind.lab
    if re.search(r"(?<![a-z])(exams?|midterm|final|quiz|moed)(?![a-z])", name):
        return DocumentKind.exam
    return None


def _page_title(page: pymupdf.Page) -> str | None:
    """The slide/section heading: the first line in the top 40% of the page whose font
    is clearly larger than the page's body text, plus lines directly below it in the
    same size (wrapped headings). Pages without such a line (e.g. a table continued
    from the previous page) have no heading."""
    try:
        data = page.get_text("dict", flags=pymupdf.TEXT_PRESERVE_WHITESPACE)
    except Exception:
        return None
    cutoff = page.rect.y0 + page.rect.height * 0.4
    lines: list[tuple[float, float, str]] = []  # (size, y, text) for every line
    for block in data.get("blocks", []):
        for line in block.get("lines", []):
            spans = [s for s in line.get("spans", []) if s.get("text", "").strip()]
            if not spans:
                continue
            size = max(s["size"] for s in spans)
            line_text = "".join(s["text"] for s in spans).strip()
            lines.append((size, line["bbox"][1], line_text))
    top_lines = sorted((ln for ln in lines if ln[1] <= cutoff), key=lambda x: x[1])
    if not top_lines:
        return None
    top = max(size for size, _, _ in top_lines)
    # Body size = the size covering the most characters among all *other* lines.
    weight: dict[float, int] = {}
    for size, _, line_text in lines:
        if size < top - 0.5:
            weight[round(size, 1)] = weight.get(round(size, 1), 0) + len(line_text)
    if weight:
        body = max(weight, key=weight.__getitem__)
        if top < body * 1.15:
            return None
    elif len(top_lines) > 3:
        return None  # many lines, all one size: body text or a table, not a heading
    heading: list[str] = []
    last_y: float | None = None
    for size, y, line_text in top_lines:
        if size < top - 0.5:
            continue
        if last_y is not None and y - last_y > top * 1.8:
            break  # a separate block of big text, not a wrapped heading
        heading.append(line_text)
        last_y = y
    title = re.sub(r"\s+", " ", " ".join(heading)).strip()
    if not title or re.fullmatch(r"[\d\s/.\-–]+", title):  # just a page number
        return None
    return title[:MAX_TITLE_CHARS]


def analyse_page(page: pymupdf.Page) -> PageInfo:
    rect = page.rect
    page_text = page.get_text("text") or ""
    image_area = 0.0
    images = page.get_image_info()
    for info in images:
        x0, y0, x1, y1 = info["bbox"]
        image_area += max(0.0, x1 - x0) * max(0.0, y1 - y0)
    area = max(rect.width * rect.height, 1.0)
    try:
        # Count vector items (lines, rects, curves), not paths: a whole diagram can
        # be one path with dozens of items.
        drawing_count = sum(len(d.get("items", ())) for d in page.get_cdrawings())
    except Exception:
        drawing_count = 0
    visual = (
        len(page_text.strip()) < VISUAL_TEXT_CHARS
        or image_area / area >= VISUAL_IMAGE_AREA
        or drawing_count >= VISUAL_DRAWINGS
    )
    return PageInfo(
        number=page.number + 1,
        text=page_text,
        width=rect.width,
        height=rect.height,
        image_count=len(images),
        drawing_count=drawing_count,
        is_visual_heavy=visual,
        title=_page_title(page),
    )


def build_outline(pdf: pymupdf.Document, pages: list[PageInfo]) -> list[dict]:
    """PDF bookmarks if present, otherwise per-page headings (typical for slides)."""
    toc = pdf.get_toc(simple=True)
    outline = [
        {"level": level, "title": title.strip(), "page": max(1, page), "source": "toc"}
        for level, title, page in toc
        if title.strip() and page >= 1
    ]
    if outline:
        return outline
    result: list[dict] = []
    previous = None
    for info in pages:
        if info.title and info.title != previous:
            result.append(
                {"level": 1, "title": info.title, "page": info.number, "source": "heading"}
            )
        previous = info.title or previous
    return result


def render_page(page: pymupdf.Page, image_path: Path, thumb_path: Path) -> None:
    settings = get_settings()
    image_path.parent.mkdir(parents=True, exist_ok=True)
    thumb_path.parent.mkdir(parents=True, exist_ok=True)
    page.get_pixmap(dpi=settings.studydesk_render_dpi, alpha=False).save(image_path)
    scale = settings.studydesk_thumb_width / max(page.rect.width, 1.0)
    page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False).save(thumb_path)


def _fail(session: Session, doc: Document, message: str) -> None:
    doc.status = DocumentStatus.failed
    doc.error = message
    session.add(doc)
    session.commit()


def ingest_document(doc_id: int) -> None:
    settings = get_settings()
    data_dir = settings.studydesk_data_dir
    with Session(get_engine()) as session:
        doc = session.get(Document, doc_id)
        if doc is None:
            return
        first_ingest = doc.page_count == 0
        doc.status = DocumentStatus.processing
        doc.error = None
        doc.pages_rendered = doc.pages_failed = 0
        session.add(doc)
        session.commit()

        try:
            pdf = pymupdf.open(data_dir / doc.path)
        except Exception as exc:
            _fail(session, doc, f"Could not open PDF: {exc}")
            return
        with pdf:
            if pdf.needs_pass:
                _fail(session, doc, "PDF is password-protected.")
                return
            if pdf.page_count == 0:
                _fail(session, doc, "PDF has no pages.")
                return
            if pdf.page_count > settings.studydesk_max_pages:
                _fail(
                    session,
                    doc,
                    f"PDF has {pdf.page_count} pages; the limit is {settings.studydesk_max_pages}.",
                )
                return

            # Idempotent: re-ingest replaces previous rows.
            session.exec(delete(Page).where(Page.document_id == doc_id))
            session.connection().execute(
                text("delete from page_fts where document_id = :d"), {"d": doc_id}
            )

            # Pass 1: text, outline, search index.
            infos: list[PageInfo] = []
            for index in range(pdf.page_count):
                try:
                    info = analyse_page(pdf[index])
                except Exception as exc:
                    log.warning("doc %s page %s analyse failed: %s", doc_id, index + 1, exc)
                    info = PageInfo(index + 1, "", 0, 0, 0, 0, True, None, error=str(exc))
                infos.append(info)
                session.add(
                    Page(
                        document_id=doc_id,
                        number=info.number,
                        text=info.text,
                        width=info.width,
                        height=info.height,
                        image_count=info.image_count,
                        drawing_count=info.drawing_count,
                        is_visual_heavy=info.is_visual_heavy,
                        error=info.error,
                    )
                )
                if info.text.strip():
                    session.connection().execute(
                        text(
                            "insert into page_fts (text, document_id, page_number) "
                            "values (:t, :d, :n)"
                        ),
                        {"t": info.text, "d": doc_id, "n": info.number},
                    )

            doc.page_count = pdf.page_count
            doc.outline_json = json.dumps(build_outline(pdf, infos), ensure_ascii=False)
            if first_ingest:
                guessed = guess_kind_from_name(doc.filename)
                if guessed:
                    doc.kind = guessed
                else:
                    landscape = sum(1 for i in infos if i.width > i.height)
                    doc.kind = (
                        DocumentKind.slides
                        if landscape >= len(infos) / 2
                        else DocumentKind.textbook
                    )
            if doc.last_page > doc.page_count:
                doc.last_page = 1
            session.add(doc)
            session.commit()

            # Pass 2: render every page (F-28).
            rows = {
                p.number: p
                for p in session.exec(select(Page).where(Page.document_id == doc_id)).all()
            }
            for index in range(pdf.page_count):
                number = index + 1
                page_row = rows.get(number)
                img_rel = page_image_rel_path(doc_id, number)
                thumb_rel = thumb_rel_path(doc_id, number)
                try:
                    render_page(pdf[index], data_dir / img_rel, data_dir / thumb_rel)
                    doc.pages_rendered += 1
                    if page_row:
                        page_row.image_path, page_row.thumbnail_path = img_rel, thumb_rel
                except Exception as exc:
                    log.warning("doc %s page %s render failed: %s", doc_id, number, exc)
                    doc.pages_failed += 1
                    if page_row:
                        page_row.error = f"render failed: {exc}"
                if page_row:
                    session.add(page_row)
                session.add(doc)
                session.commit()

        if doc.pages_failed == doc.page_count:
            _fail(session, doc, "Every page failed to render.")
            return
        doc.status = DocumentStatus.ready
        session.add(doc)
        session.commit()
