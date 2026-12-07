"""Phase 7 frontend smoke tests: static serving, file:// compatibility (no ES modules), DOM hooks."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

import api
from db.pool import db_manager

FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend"


def test_frontend_file_protocol_compatibility_and_dom_ids():
    html = (FRONTEND_DIR / "index.html").read_text(encoding="utf-8")
    assert 'type="module"' not in html
    assert "js/db_terminal.js" in html
    assert "css/db_views.css" in html
    for required_id in (
        "backendBadge",
        "dbBadge",
        "userAuthChip",
        "authModal",
        "liveMarketOrderTicket",
        "view-markets",
        "view-wallet",
        "view-portfolio",
        "view-orders",
        "view-analytics",
        "view-admin",
    ):
        assert f'id="{required_id}"' in html, f"Missing DOM element #{required_id}"


def test_frontend_static_assets_served_by_fastapi(monkeypatch):
    monkeypatch.setenv("BEARBULL_DB_ENABLED", "false")
    db_manager.dispose()
    with TestClient(api.app) as client:
        r_html = client.get("/")
        assert r_html.status_code == 200
        assert "BEARBULL" in r_html.text

        r_js = client.get("/js/db_terminal.js")
        assert r_js.status_code == 200
        assert "BearBullDB" in r_js.text

        r_css = client.get("/css/db_views.css")
        assert r_css.status_code == 200
        assert "db-empty-banner" in r_css.text
