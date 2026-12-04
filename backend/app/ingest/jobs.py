"""Background ingest worker (spec 11: ingest runs as a background job with progress).

One worker thread: documents are processed in upload order. Documents left
queued/processing by a previous run are picked up again at startup.
"""

import logging
from concurrent.futures import ThreadPoolExecutor

from sqlmodel import Session, select

from app.config import get_settings
from app.db import get_engine
from app.ingest.pipeline import ingest_document
from app.models import Document, DocumentStatus

log = logging.getLogger(__name__)

_executor: ThreadPoolExecutor | None = None


def _run(doc_id: int) -> None:
    try:
        ingest_document(doc_id)
    except Exception:  # never let the worker die silently
        log.exception("ingest of document %s crashed", doc_id)
        with Session(get_engine()) as session:
            doc = session.get(Document, doc_id)
            if doc:
                doc.status = DocumentStatus.failed
                doc.error = "Ingest crashed; see server log."
                session.add(doc)
                session.commit()


def enqueue(doc_id: int) -> None:
    global _executor
    if get_settings().studydesk_ingest_sync:
        _run(doc_id)
        return
    if _executor is None:
        _executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ingest")
    _executor.submit(_run, doc_id)


def resume_pending() -> None:
    with Session(get_engine()) as session:
        pending = session.exec(
            select(Document.id).where(
                Document.status.in_([DocumentStatus.queued, DocumentStatus.processing])  # type: ignore[union-attr]
            )
        ).all()
    for doc_id in pending:
        log.info("resuming ingest of document %s", doc_id)
        enqueue(doc_id)


def shutdown() -> None:
    global _executor
    if _executor is not None:
        _executor.shutdown(wait=False, cancel_futures=True)
        _executor = None
