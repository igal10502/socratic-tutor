"""Library + reader API (F-01, F-02, F-03, F-13 documents)."""

from app.models import Document, DocumentStatus
from tests.conftest import upload


def test_course_crud(client):
    resp = client.post(
        "/courses", json={"name": "  Networks ", "mode": "exam", "deadline": "2027-02-01"}
    )
    assert resp.status_code == 201
    course = resp.json()
    assert course["name"] == "Networks"
    assert course["teaching_language"] == "auto"

    resp = client.patch(f"/courses/{course['id']}", json={"mode": "cram"})
    assert resp.json()["mode"] == "cram"
    assert [c["name"] for c in client.get("/courses").json()] == ["Networks"]

    assert client.post("/courses", json={"name": ""}).status_code == 422
    assert client.post("/courses", json={"name": "x", "mode": "nope"}).status_code == 422
    assert client.get("/courses/999").status_code == 404


def test_upload_multiple_pdfs_and_reject_non_pdf(client, course, lecture_pdf, tmp_path):
    fake = tmp_path / "notes.pdf"
    fake.write_text("not really a pdf")
    resp = upload(
        client, course["id"], lecture_pdf, lecture_pdf, fake, names=["a.pdf", "b.pdf", "notes.pdf"]
    )
    assert resp.status_code == 200
    body = resp.json()
    assert [d["filename"] for d in body["documents"]] == ["a.pdf", "b.pdf"]
    assert body["rejected"] == [{"filename": "notes.pdf", "reason": "Not a PDF file."}]

    docs = client.get(f"/courses/{course['id']}/documents").json()
    assert [d["status"] for d in docs] == ["ready", "ready"]
    summary = client.get(f"/courses/{course['id']}").json()
    assert summary["document_count"] == 2
    assert summary["page_count"] == 8


def test_upload_size_limit(client, course, lecture_pdf, monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "studydesk_max_upload_mb", 0)
    body = upload(client, course["id"], lecture_pdf).json()
    assert body["documents"] == []
    assert "larger than" in body["rejected"][0]["reason"]


def test_document_file_pages_and_images(client, course, lecture_pdf):
    doc = upload(client, course["id"], lecture_pdf).json()["documents"][0]
    doc_id = doc["id"]

    resp = client.get(f"/documents/{doc_id}/file")
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "application/pdf"
    assert resp.content == lecture_pdf.read_bytes()

    full = client.get(f"/documents/{doc_id}").json()
    assert [o["title"] for o in full["outline"]][:2] == ["Lecture 5: CPU Scheduling", "Round Robin"]

    pages = client.get(f"/documents/{doc_id}/pages").json()
    assert [p["number"] for p in pages] == [1, 2, 3, 4]
    assert pages[2]["is_visual_heavy"] is True
    assert pages[0]["thumbnail_url"] == f"/documents/{doc_id}/pages/1/thumbnail"

    page2 = client.get(f"/documents/{doc_id}/pages/2").json()
    assert "time quantum" in page2["text"]

    img = client.get(f"/documents/{doc_id}/pages/3/image")
    assert img.status_code == 200
    assert img.headers["content-type"] == "image/png"
    assert img.content[:8] == b"\x89PNG\r\n\x1a\n"
    assert client.get(f"/documents/{doc_id}/pages/9").status_code == 404


def test_search_returns_pages_with_highlighted_snippets(client, course, lecture_pdf):
    doc_id = upload(client, course["id"], lecture_pdf).json()["documents"][0]["id"]

    hits = client.get(f"/documents/{doc_id}/search", params={"q": "quantum"}).json()
    assert [h["page"] for h in hits] == [2]
    assert "\u0002quantum\u0003" in hits[0]["snippet"].lower()

    # Prefix match on the last word (type-ahead), all words required.
    assert [
        h["page"]
        for h in client.get(f"/documents/{doc_id}/search", params={"q": "context-sw"}).json()
    ] == [2]
    assert client.get(f"/documents/{doc_id}/search", params={"q": "quantum zebra"}).json() == []
    # FTS syntax in user input must not crash the query.
    for q in ['"', "AND OR", "*", "!!!", "NEAR(", "a:b"]:
        assert client.get(f"/documents/{doc_id}/search", params={"q": q}).status_code == 200

    course_hits = client.get(f"/courses/{course['id']}/search", params={"q": "gantt"}).json()
    assert [h["page"] for h in course_hits] == [3]


def test_last_page_is_remembered(client, course, lecture_pdf):
    doc_id = upload(client, course["id"], lecture_pdf).json()["documents"][0]["id"]
    assert client.get(f"/documents/{doc_id}").json()["last_page"] == 1

    resp = client.patch(f"/documents/{doc_id}", json={"last_page": 3})
    assert resp.json()["last_page"] == 3
    assert resp.json()["last_opened_at"] is not None
    # Reopening (new request) returns to the same page.
    assert client.get(f"/documents/{doc_id}").json()["last_page"] == 3
    # Clamped to the page count.
    assert client.patch(f"/documents/{doc_id}", json={"last_page": 99}).json()["last_page"] == 4
    assert client.patch(f"/documents/{doc_id}", json={"last_page": 0}).status_code == 422


def test_delete_document_and_course_remove_files(client, course, lecture_pdf, data_dir):
    doc_id = upload(client, course["id"], lecture_pdf).json()["documents"][0]["id"]
    assert (data_dir / "pages" / str(doc_id)).exists()

    assert client.delete(f"/documents/{doc_id}").status_code == 204
    assert not (data_dir / "pages" / str(doc_id)).exists()
    assert not (data_dir / "pdfs" / f"{doc_id}.pdf").exists()
    assert client.get(f"/documents/{doc_id}").status_code == 404
    assert client.get(f"/courses/{course['id']}/search", params={"q": "quantum"}).json() == []

    doc2 = upload(client, course["id"], lecture_pdf).json()["documents"][0]["id"]
    assert client.delete(f"/courses/{course['id']}").status_code == 204
    assert client.get(f"/documents/{doc2}").status_code == 404
    assert not (data_dir / "thumbs" / str(doc2)).exists()


def test_document_ids_are_never_reused(client, course, lecture_pdf):
    """Page image URLs are cached by the browser, so a new upload must not take a
    deleted document's id."""
    first = upload(client, course["id"], lecture_pdf).json()["documents"][0]["id"]
    assert client.delete(f"/documents/{first}").status_code == 204
    second = upload(client, course["id"], lecture_pdf).json()["documents"][0]["id"]
    assert second > first


def test_interrupted_ingest_resumes_on_startup(lecture_pdf, data_dir):
    """A document left 'processing' by a crash/restart is ingested at next startup."""
    import shutil

    from fastapi.testclient import TestClient
    from sqlmodel import Session

    from app.db import get_engine, init_db
    from app.main import create_app
    from app.models import Course

    init_db()
    with Session(get_engine()) as s:
        course = Course(name="OS")
        s.add(course)
        s.commit()
        s.refresh(course)
        doc = Document(
            course_id=course.id,
            filename="l.pdf",
            path="pdfs/1.pdf",
            status=DocumentStatus.processing,
        )
        s.add(doc)
        s.commit()
        s.refresh(doc)
        doc_id = doc.id
    (data_dir / "pdfs").mkdir(parents=True, exist_ok=True)
    shutil.copyfile(lecture_pdf, data_dir / "pdfs" / "1.pdf")

    with TestClient(create_app()) as client:
        body = client.get(f"/documents/{doc_id}").json()
    assert body["status"] == "ready"
    assert body["pages_rendered"] == 4
