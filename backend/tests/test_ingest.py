"""Ingest pipeline: text, outline, visual flags, page renders (F-02, F-28)."""

import pymupdf

from app.ingest import pipeline
from app.ingest.pipeline import analyse_page, build_outline, guess_kind_from_name
from app.models import DocumentKind
from tests.conftest import upload
from tests.pdf_factory import make_lecture_pdf


def test_analyse_flags_visual_pages_and_reads_titles(lecture_pdf):
    with pymupdf.open(lecture_pdf) as pdf:
        infos = [analyse_page(page) for page in pdf]
    assert [i.title for i in infos] == [
        "Lecture 5: CPU Scheduling",
        "Round Robin",
        "Gantt chart",
        "Hardware timer",
    ]
    text_page, diagram_page, image_page = infos[1], infos[2], infos[3]
    assert "quantum" in text_page.text
    assert not text_page.is_visual_heavy
    # Vector diagram: no embedded image, but many drawings -> visual (spec 6.2 step 2).
    assert diagram_page.image_count == 0
    assert diagram_page.drawing_count >= pipeline.VISUAL_DRAWINGS
    assert diagram_page.is_visual_heavy
    assert image_page.image_count == 1
    assert image_page.is_visual_heavy


def test_outline_falls_back_to_headings_without_toc(lecture_pdf):
    with pymupdf.open(lecture_pdf) as pdf:
        outline = build_outline(pdf, [analyse_page(p) for p in pdf])
    assert [(o["title"], o["page"], o["source"]) for o in outline] == [
        ("Lecture 5: CPU Scheduling", 1, "heading"),
        ("Round Robin", 2, "heading"),
        ("Gantt chart", 3, "heading"),
        ("Hardware timer", 4, "heading"),
    ]


def test_page_without_a_larger_heading_has_no_title():
    """E.g. a table continued from the previous page: all text the same size."""
    pdf = pymupdf.open()
    page = pdf.new_page()
    for i in range(8):
        page.insert_text((40, 60 + i * 16), f"F-{i:02d}   Requirement text {i}   MVP", fontsize=11)
    assert analyse_page(page).title is None
    # One larger line above body text is a heading.
    page2 = pdf.new_page()
    page2.insert_text((40, 60), "6.5 Requirements", fontsize=16)
    for i in range(5):
        page2.insert_text((40, 90 + i * 16), f"row {i} of the table", fontsize=11)
    assert analyse_page(page2).title == "6.5 Requirements"


def test_outline_uses_pdf_bookmarks_when_present(tmp_path):
    path = make_lecture_pdf(tmp_path / "toc.pdf", with_toc=True)
    with pymupdf.open(path) as pdf:
        outline = build_outline(pdf, [analyse_page(p) for p in pdf])
    assert [(o["level"], o["title"], o["page"]) for o in outline] == [
        (1, "Introduction", 1),
        (1, "Algorithms", 2),
        (2, "Gantt charts", 3),
    ]
    assert {o["source"] for o in outline} == {"toc"}


def test_guess_kind_from_name():
    assert guess_kind_from_name("OS-lab3-threads.pdf") == DocumentKind.lab
    assert guess_kind_from_name("midterm 2025 moed A.pdf") == DocumentKind.exam
    assert guess_kind_from_name("lecture5.pdf") is None
    assert guess_kind_from_name("syllabus.pdf") is None
    assert guess_kind_from_name("complexity-examples.pdf") is None


def test_every_page_gets_a_stored_png_and_thumbnail(client, course, lecture_pdf, data_dir):
    doc = upload(client, course["id"], lecture_pdf).json()["documents"][0]
    doc = client.get(f"/documents/{doc['id']}").json()
    assert doc["status"] == "ready"
    assert doc["page_count"] == 4
    assert doc["pages_rendered"] == 4
    assert doc["kind"] == "slides"  # landscape pages
    for n in range(1, 5):
        img = data_dir / "pages" / str(doc["id"]) / f"{n:04d}.png"
        thumb = data_dir / "thumbs" / str(doc["id"]) / f"{n:04d}.png"
        assert img.exists() and thumb.exists()
    # A4 landscape is 842pt wide; at 150 DPI that's ~1754 px.
    page_png = pymupdf.Pixmap(str(data_dir / "pages" / str(doc["id"]) / "0001.png"))
    assert abs(page_png.width - 842 * 150 / 72) <= 2
    thumb_png = pymupdf.Pixmap(str(data_dir / "thumbs" / str(doc["id"]) / "0001.png"))
    assert abs(thumb_png.width - 200) <= 1


def test_portrait_pdf_is_classified_as_textbook(client, course, tmp_path):
    path = make_lecture_pdf(tmp_path / "chapter3.pdf", portrait=True)
    doc = upload(client, course["id"], path).json()["documents"][0]
    assert client.get(f"/documents/{doc['id']}").json()["kind"] == "textbook"


def test_a_failed_page_does_not_fail_the_document(client, course, lecture_pdf, monkeypatch):
    real_render = pipeline.render_page

    def flaky(page, image_path, thumb_path):
        if page.number == 1:  # second page
            raise RuntimeError("boom")
        real_render(page, image_path, thumb_path)

    monkeypatch.setattr(pipeline, "render_page", flaky)
    doc = upload(client, course["id"], lecture_pdf).json()["documents"][0]
    doc = client.get(f"/documents/{doc['id']}").json()
    assert doc["status"] == "ready"
    assert doc["pages_rendered"] == 3
    assert doc["pages_failed"] == 1
    page2 = client.get(f"/documents/{doc['id']}/pages/2").json()
    assert page2["image_url"] is None
    assert "boom" in page2["error"]
    assert "quantum" in page2["text"]  # text still extracted
    assert client.get(f"/documents/{doc['id']}/pages/2/image").status_code == 404
    assert client.get(f"/documents/{doc['id']}/pages/3/image").status_code == 200


def test_too_many_pages_fails_with_a_clear_error(client, course, tmp_path, monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "studydesk_max_pages", 3)
    doc = upload(client, course["id"], make_lecture_pdf(tmp_path / "big.pdf")).json()
    doc = client.get(f"/documents/{doc['documents'][0]['id']}").json()
    assert doc["status"] == "failed"
    assert "limit is 3" in doc["error"]


def test_reingest_is_idempotent(client, course, lecture_pdf):
    from app.ingest.pipeline import ingest_document

    doc_id = upload(client, course["id"], lecture_pdf).json()["documents"][0]["id"]
    ingest_document(doc_id)
    assert len(client.get(f"/documents/{doc_id}/pages").json()) == 4
    hits = client.get(f"/documents/{doc_id}/search", params={"q": "quantum"}).json()
    assert [h["page"] for h in hits] == [2]  # FTS rows not duplicated
