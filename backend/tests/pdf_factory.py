"""Build small lecture-like PDFs for tests (no binary fixtures in the repo)."""

from pathlib import Path

import pymupdf

LANDSCAPE = pymupdf.paper_rect("a4-l")
PORTRAIT = pymupdf.paper_rect("a4")

BODY = (
    "Round Robin gives every process a time quantum q. When the quantum expires the "
    "process is preempted and moved to the back of the ready queue. A small quantum "
    "improves response time but increases context-switch overhead; a very large "
    "quantum degenerates into FCFS. Waiting time is turnaround time minus burst time. "
)


def _title(page: pymupdf.Page, title: str) -> None:
    page.insert_text((40, 60), title, fontsize=28)


def make_lecture_pdf(
    path: Path, *, with_toc: bool = False, portrait: bool = False, pages: int = 4
) -> Path:
    rect = PORTRAIT if portrait else LANDSCAPE
    doc = pymupdf.open()

    # 1: title slide
    p = doc.new_page(width=rect.width, height=rect.height)
    _title(p, "Lecture 5: CPU Scheduling")
    p.insert_text((40, 120), "Operating Systems, Spring 2027", fontsize=14)

    # 2: text-heavy slide
    p = doc.new_page(width=rect.width, height=rect.height)
    _title(p, "Round Robin")
    p.insert_textbox(pymupdf.Rect(40, 90, rect.width - 40, rect.height - 40), BODY * 3, fontsize=12)

    # 3: vector diagram (a Gantt chart drawn with paths; no embedded image)
    p = doc.new_page(width=rect.width, height=rect.height)
    _title(p, "Gantt chart")
    shape = p.new_shape()
    x = 60.0
    for i, width in enumerate([80, 40, 60, 80, 40, 60, 30, 50, 70, 40] * 3):
        shape.draw_rect(pymupdf.Rect(x, 200 + (i % 3) * 40, x + width / 3, 230 + (i % 3) * 40))
        x += width / 3
    shape.finish(color=(0, 0, 0), fill=(0.6, 0.8, 1.0))
    for i in range(12):
        shape.draw_line((60 + i * 50, 330), (60 + i * 50, 340))
    shape.finish(color=(0, 0, 0))
    shape.commit()
    p.insert_text((60, 360), "P1 P2 P3", fontsize=10)

    # 4: embedded raster image
    p = doc.new_page(width=rect.width, height=rect.height)
    _title(p, "Hardware timer")
    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 64, 64), False)
    pix.set_rect(pix.irect, (200, 120, 40))
    p.insert_image(pymupdf.Rect(60, 90, rect.width - 60, rect.height - 40), pixmap=pix)

    for i in range(4, pages):
        p = doc.new_page(width=rect.width, height=rect.height)
        _title(p, f"Extra slide {i + 1}")
        p.insert_textbox(pymupdf.Rect(40, 90, rect.width - 40, rect.height - 40), BODY * 2)

    if with_toc:
        doc.set_toc([[1, "Introduction", 1], [1, "Algorithms", 2], [2, "Gantt charts", 3]])
    doc.save(path)
    doc.close()
    return path
