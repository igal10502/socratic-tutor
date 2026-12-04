"""Page lookup over the FTS5 index (F-03 search; later: tutor context retrieval)."""

import re
from dataclasses import dataclass

from sqlalchemy import text
from sqlmodel import Session

# Snippet highlight markers; the frontend turns them into <mark>.
HL_START, HL_END = "\u0002", "\u0003"


@dataclass
class PageHit:
    document_id: int
    page: int
    snippet: str


def to_match_query(query: str) -> str | None:
    """Turn free text into a safe FTS5 query: every word must match, last word as prefix."""
    tokens = re.findall(r"\w+", query, flags=re.UNICODE)
    if not tokens:
        return None
    quoted = [f'"{t}"' for t in tokens]
    quoted[-1] += "*"
    return " ".join(quoted)


def search_pages(
    session: Session, query: str, *, document_ids: list[int], limit: int = 50
) -> list[PageHit]:
    match = to_match_query(query)
    if not match or not document_ids:
        return []
    params: dict = {"q": match, "limit": limit}
    placeholders = []
    for i, doc_id in enumerate(document_ids):
        params[f"d{i}"] = doc_id
        placeholders.append(f":d{i}")
    rows = session.connection().execute(
        text(
            f"""
            select document_id, page_number,
                   snippet(page_fts, 0, '{HL_START}', '{HL_END}', '…', 14)
            from page_fts
            where page_fts match :q and document_id in ({", ".join(placeholders)})
            order by rank
            limit :limit
            """
        ),
        params,
    )
    return [PageHit(int(d), int(p), s) for d, p, s in rows]
