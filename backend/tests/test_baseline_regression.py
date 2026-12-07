"""Phase 0 baseline regression tests: determinism, existing routes, WS, and DB-off/down resilience."""

from __future__ import annotations

import hashlib
import json

from fastapi.testclient import TestClient

import api
from db.pool import db_manager
from simulation import ExperimentGenome, Simulation


def _event_log_hash(event_log: list[dict]) -> str:
    stripped = [{k: v for k, v in rec.items() if k != "timestamp"} for rec in event_log]
    payload = json.dumps(stripped, sort_keys=True).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def test_simulation_determinism_matches_baseline(baseline_snapshot: dict):
    sim = Simulation(ExperimentGenome(seed=42, ticks=500))
    sim.run()
    assert sim.genome.genome_hash() == baseline_snapshot["genome_hash"]
    assert len(sim.event_log) == baseline_snapshot["event_log_len"]
    assert len(sim.engine.trade_log) == baseline_snapshot["trade_count"]
    assert len(sim.agents) == baseline_snapshot["agents_count"]
    assert _event_log_hash(sim.event_log) == baseline_snapshot["event_log_sha256_no_ts"]


def test_existing_get_routes_match_baseline_with_db_disabled(monkeypatch, baseline_snapshot: dict):
    monkeypatch.setenv("BEARBULL_DB_ENABLED", "false")
    db_manager.dispose()

    sim = Simulation(ExperimentGenome(seed=42, ticks=500))
    sim.run()
    api.RUNS.clear()
    api.RUNS["baseline"] = sim

    with TestClient(api.app, raise_server_exceptions=False) as client:
        for path, expected in baseline_snapshot["get_routes"].items():
            resp = client.get(path)
            assert resp.status_code == expected["status_code"], f"Mismatch on {path}"
            if "body" in expected:
                assert resp.json() == expected["body"]
            if "keys" in expected and expected["keys"] is not None:
                assert sorted(resp.json().keys()) == expected["keys"]
            if "line_count" in expected and expected["line_count"] is not None:
                assert len(resp.text.splitlines()) == expected["line_count"]


def test_app_boots_cleanly_when_db_unreachable(monkeypatch):
    monkeypatch.setenv("BEARBULL_DB_ENABLED", "true")
    monkeypatch.setenv("MYSQL_HOST", "127.0.0.1")
    monkeypatch.setenv("MYSQL_PORT", "39999")
    monkeypatch.setenv("DATABASE_URL", "")
    db_manager.dispose()

    # Lifespan startup must never raise even when MySQL is unreachable
    with TestClient(api.app) as client:
        r_health = client.get("/api/health")
        assert r_health.status_code == 200
        assert r_health.json()["status"] == "online"

        r_db = client.get("/api/db/health")
        assert r_db.status_code == 200
        data = r_db.json()
        assert data["enabled"] is True
        assert data["connected"] is False
        assert data["status"] == "unreachable"

    db_manager.dispose()


def test_websocket_tick_message_unchanged(monkeypatch, baseline_snapshot: dict):
    monkeypatch.setenv("BEARBULL_DB_ENABLED", "false")
    db_manager.dispose()
    api.RUNS.clear()

    with TestClient(api.app) as client:
        resp = client.post(
            "/api/v1/experiments",
            json={"name": "ws_test", "seed": 42, "ticks": 5, "tick_interval_ms": 10},
        )
        assert resp.status_code == 200
        run_id = resp.json()["run_id"]

        with client.websocket_connect(f"/ws/{run_id}") as ws:
            msg = ws.receive_json()
            assert msg["type"] in baseline_snapshot["ws_message_types"]
            assert msg["run_id"] == run_id
            assert "record" in msg and "snapshot" in msg and "leaderboard" in msg and "regime" in msg
