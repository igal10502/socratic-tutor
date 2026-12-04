import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.db import get_engine
from tests.pdf_factory import make_lecture_pdf


@pytest.fixture(autouse=True)
def isolated_data_dir(tmp_path, monkeypatch):
    """Point every test at a throwaway data folder so tests never touch data/."""
    monkeypatch.setenv("STUDYDESK_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("STUDYDESK_INGEST_SYNC", "1")  # ingest inline, deterministic
    get_settings.cache_clear()
    get_engine.cache_clear()
    yield
    get_engine().dispose()
    get_settings.cache_clear()
    get_engine.cache_clear()


@pytest.fixture
def data_dir():
    return get_settings().studydesk_data_dir


@pytest.fixture
def client():
    from app.main import create_app

    with TestClient(create_app()) as c:
        yield c


@pytest.fixture
def lecture_pdf(tmp_path):
    return make_lecture_pdf(tmp_path / "lecture5-scheduling.pdf")


@pytest.fixture
def course(client):
    resp = client.post("/courses", json={"name": "Operating Systems", "mode": "exam"})
    assert resp.status_code == 201
    return resp.json()


def upload(client, course_id, *paths, names=None):
    files = []
    for i, path in enumerate(paths):
        name = names[i] if names else path.name
        files.append(("files", (name, path.read_bytes(), "application/pdf")))
    return client.post(f"/courses/{course_id}/documents", files=files)
