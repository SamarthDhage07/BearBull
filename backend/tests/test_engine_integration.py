"""Phase 5 tests: determinism with sink on/off, Path A HumanProxy engine fills, shocks, agent leaderboard, WS."""

from __future__ import annotations

import hashlib
import json
import time

from fastapi.testclient import TestClient
from sqlalchemy import text

import api
from db.engine_bridge import engine_bridge
from db.pool import db_manager
from db.seed import seed_all
from simulation import ExperimentGenome, Simulation


def _event_log_hash(event_log: list[dict]) -> str:
    stripped = [{k: v for k, v in rec.items() if k != "timestamp"} for rec in event_log]
    return hashlib.sha256(json.dumps(stripped, sort_keys=True).encode("utf-8")).hexdigest()


def test_determinism_and_throughput_with_sink_enabled(live_api_client: TestClient, mysql_test_engine, baseline_snapshot: dict):
    seed_all(mysql_test_engine)

    # 1. Baseline timing without observer
    t0 = time.perf_counter()
    sim_off = Simulation(ExperimentGenome(seed=42, ticks=500))
    sim_off.run()
    dt_off = time.perf_counter() - t0

    # 2. With PersistenceSink observer attached
    sim_on = Simulation(ExperimentGenome(seed=42, ticks=500))
    db_run_id = engine_bridge.register_run("det_500", sim_on, db=db_manager, experiment_code="EXP-001")
    assert db_run_id is not None

    t1 = time.perf_counter()
    sim_on.run()
    dt_on = time.perf_counter() - t1

    engine_bridge.finalize_run("det_500", sim_on, db=db_manager)

    assert _event_log_hash(sim_on.event_log) == baseline_snapshot["event_log_sha256_no_ts"]
    assert _event_log_hash(sim_on.event_log) == _event_log_hash(sim_off.event_log)
    # Non-blocking queue overhead must be tiny (allow generous margin for CI/Windows jitter, assert <= +25% or < +0.15s)
    assert dt_on <= max(dt_off * 1.25, dt_off + 0.15), f"Sink slowed simulation: off={dt_off:.3f}s on={dt_on:.3f}s"

    # Verify agent leaderboard & run completion persisted in MySQL
    r_runs = live_api_client.get("/api/runs")
    assert r_runs.status_code == 200
    assert any(r["run_id"] == db_run_id and r["status"] == "COMPLETED" for r in r_runs.json()["items"])

    r_run_detail = live_api_client.get(f"/api/runs/{db_run_id}")
    assert r_run_detail.status_code == 200
    assert len(r_run_detail.json()["agent_leaderboard"]) == len(sim_on.agents)


def test_path_a_human_order_risk_rejection_shock_and_ws(live_api_client: TestClient, mysql_test_engine):
    seed_all(mysql_test_engine)
    api.RUNS.clear()

    r_reg = live_api_client.post(
        "/api/auth/register",
        json={"username": "engine_trader", "email": "eng@bearbull.in", "password": "Password123!"},
    )
    assert r_reg.status_code == 201
    token = r_reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    with mysql_test_engine.connect() as conn:
        bbx_id = conn.execute(text("SELECT stock_id FROM stocks WHERE ticker = 'BBX'")).scalar()

    # Unauthenticated /ws/user fails
    with live_api_client.websocket_connect("/ws/user") as ws_bad:
        ws_bad.send_json({"type": "auth", "token": "invalid.token.here"})
        err_msg = ws_bad.receive_json()
        assert err_msg["type"] == "error"

    # Start live Path A simulation for BBX
    r_exp = live_api_client.post(
        "/api/v1/experiments",
        json={"name": "live_path_a", "seed": 42, "symbol": "BBX", "ticks": 40, "tick_interval_ms": 20},
    )
    assert r_exp.status_code == 200
    ext_run_id = r_exp.json()["run_id"]

    # Inject a shock -> persists market_events row
    r_shock = live_api_client.post(
        f"/api/v1/experiments/{ext_run_id}/shock",
        json={"shock_type": "flash_crash", "magnitude": 1.5, "duration_ticks": 10},
    )
    assert r_shock.status_code == 200

    # Connect authenticated user WebSocket and place Path A orders
    with live_api_client.websocket_connect(f"/ws/user?token={token}") as ws_user:
        auth_ok = ws_user.receive_json()
        assert auth_ok["type"] == "auth_ok"

        # 1. Oversized order (> RiskEngine.max_order_qty=100) rejected by engine RiskEngine, reservation released
        r_rej = live_api_client.post(
            "/api/orders",
            headers=headers,
            json={"stock_id": bbx_id, "side": "BUY", "order_type": "LIMIT", "quantity": 150, "limit_price": 100.0},
        )
        assert r_rej.status_code == 201
        assert r_rej.json()["status"] == "REJECTED"
        assert float(r_rej.json()["reserved_amount"]) == 0.0
        assert live_api_client.get("/api/wallet", headers=headers).json()["reserved_balance"] == 0.0

        # Drain WS messages from rejected order
        msg1 = ws_user.receive_json()
        msg2 = ws_user.receive_json()
        msg3 = ws_user.receive_json()
        assert {msg1["type"], msg2["type"], msg3["type"]} == {"order_update", "wallet_update", "portfolio_update"}

        # 2. Valid MARKET BUY through engine fills against resting book
        r_mkt = live_api_client.post(
            "/api/orders",
            headers=headers,
            json={"stock_id": bbx_id, "side": "BUY", "order_type": "MARKET", "quantity": 2},
        )
        assert r_mkt.status_code == 201
        assert r_mkt.json()["status"] == "FILLED"
        assert r_mkt.json()["engine_order_id"] is not None

        # 3. Passive LIMIT BUY near mid fills on subsequent simulation ticks (via sink)
        r_lim = live_api_client.post(
            "/api/orders",
            headers=headers,
            json={"stock_id": bbx_id, "side": "BUY", "order_type": "LIMIT", "quantity": 2, "limit_price": 105.0},
        )
        assert r_lim.status_code == 201

    # Wait briefly for background simulation task to finish and flush
    time.sleep(1.0)
    assert db_manager.sink.flush(timeout=3.0)

    with mysql_test_engine.connect() as conn:
        shock_cnt = conn.execute(
            text("SELECT COUNT(*) FROM market_events WHERE event_type = 'FLASH_CRASH'")
        ).scalar()
        assert shock_cnt >= 1
