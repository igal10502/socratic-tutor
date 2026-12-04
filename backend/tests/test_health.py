from fastapi.testclient import TestClient

from app.main import create_app


def test_health_reports_ok_and_db():
    with TestClient(create_app()) as client:
        resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["db"]["ok"] is True
    assert body["db"]["fts5"] is True
    assert body["tutor_prompt_loaded"] is True
    assert "anthropic_api_key" not in body
