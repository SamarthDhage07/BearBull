"""Phase 6 tests: analytics SQL, SMA/window procs, dividends/EOD cursors, admin RBAC, and 008 demo queries."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from db.migrate import parse_sql_statements
from db.seed import seed_all


def _login(client: TestClient, username: str, password: str) -> dict:
    r = client.post("/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_analytics_endpoints_and_fn_sma(live_api_client: TestClient, mysql_test_engine):
    seed_all(mysql_test_engine)

    with mysql_test_engine.connect() as conn:
        sid = conn.execute(text("SELECT stock_id FROM stocks WHERE ticker = 'TATAIND'")).scalar()
        sma5 = conn.execute(text("SELECT fn_sma(:sid, 5, '1D')"), {"sid": sid}).scalar()
        manual = conn.execute(
            text(
                "SELECT AVG(close) FROM (SELECT close FROM stock_price_history "
                "WHERE stock_id = :sid AND interval_type = '1D' ORDER BY bucket_start DESC LIMIT 5) t"
            ),
            {"sid": sid},
        ).scalar()
        assert float(sma5) == pytest.approx(float(manual), abs=0.001)

    r_sa = live_api_client.get(f"/api/analytics/stock/{sid}?interval=1D")
    assert r_sa.status_code == 200
    body = r_sa.json()
    assert body["sma_5"] == pytest.approx(float(sma5), abs=0.01)
    assert len(body["series"]) > 0
    assert "rolling_volatility_pct" in body["series"][-1]

    r_lb = live_api_client.get("/api/analytics/leaderboard")
    assert r_lb.status_code == 200
    assert len(r_lb.json()["items"]) >= 3

    r_sec = live_api_client.get("/api/analytics/sector-performance")
    assert r_sec.status_code == 200
    assert len(r_sec.json()["items"]) >= 6

    r_vol = live_api_client.get("/api/analytics/volume")
    assert r_vol.status_code == 200
    assert len(r_vol.json()["by_stock"]) >= 10


def test_admin_rbac_dividends_cursor_and_eod_cursors(live_api_client: TestClient, mysql_test_engine):
    seed_all(mysql_test_engine)
    trader_headers = _login(live_api_client, "trader1", "Trader@12345")
    admin_headers = _login(live_api_client, "admin", "Admin@12345")

    # RBAC: trader cannot hit admin endpoints
    r_forbid = live_api_client.post("/api/admin/eod", headers=trader_headers)
    assert r_forbid.status_code == 403

    # Admin creates a new company + stock, updates, and soft-delists a separate temp stock
    sectors = live_api_client.get("/api/admin/sectors", headers=admin_headers).json()["items"]
    tech_sec = next(s for s in sectors if s["name"] == "Technology")
    r_co = live_api_client.post(
        "/api/admin/companies",
        headers=admin_headers,
        json={"name": "Quantum Bharat Tech", "sector_id": tech_sec["sector_id"], "description": "Quantum computing"},
    )
    assert r_co.status_code == 201
    co_id = r_co.json()["company_id"]

    r_st = live_api_client.post(
        "/api/admin/stocks",
        headers=admin_headers,
        json={"company_id": co_id, "ticker": "QTECH", "initial_price": 500.0},
    )
    assert r_st.status_code == 201
    qtech_id = r_st.json()["stock_id"]

    # 1. Pay dividend with ZERO holders -> succeeds cleanly, marks PAID
    r_div0 = live_api_client.post(
        "/api/admin/dividends",
        headers=admin_headers,
        json={"stock_id": qtech_id, "amount_per_share": 5.0},
    )
    assert r_div0.status_code == 201
    r_pay0 = live_api_client.post(f"/api/admin/dividends/{r_div0.json()['dividend_id']}/pay", headers=admin_headers)
    assert r_pay0.status_code == 200
    assert r_pay0.json()["holders_paid"] == 0

    # 2. Trader1 buys 10 shares of QTECH, admin declares & pays ₹10/share dividend -> trader1 wallet credited +100
    bal_before = live_api_client.get("/api/wallet", headers=trader_headers).json()["balance"]
    live_api_client.post(
        "/api/orders",
        headers=trader_headers,
        json={"stock_id": qtech_id, "side": "BUY", "order_type": "MARKET", "quantity": 10},
    )
    bal_after_buy = live_api_client.get("/api/wallet", headers=trader_headers).json()["balance"]
    assert bal_after_buy == pytest.approx(bal_before - 5000.0, abs=0.01)

    r_div1 = live_api_client.post(
        "/api/admin/dividends",
        headers=admin_headers,
        json={"stock_id": qtech_id, "amount_per_share": 10.0},
    )
    div1_id = r_div1.json()["dividend_id"]
    r_pay1 = live_api_client.post(f"/api/admin/dividends/{div1_id}/pay", headers=admin_headers)
    assert r_pay1.status_code == 200
    assert r_pay1.json()["holders_paid"] == 1
    assert float(r_pay1.json()["total_paid"]) == pytest.approx(100.0, abs=0.01)

    bal_after_div = live_api_client.get("/api/wallet", headers=trader_headers).json()["balance"]
    assert bal_after_div == pytest.approx(bal_after_buy + 100.0, abs=0.01)

    # Paying already-PAID dividend fails cleanly (400)
    r_pay_dup = live_api_client.post(f"/api/admin/dividends/{div1_id}/pay", headers=admin_headers)
    assert r_pay_dup.status_code == 400

    # 3. Trader1 places open DAY BUY order (reserves cash), then admin runs EOD -> order expires, reservation released, snapshot saved
    r_day_ord = live_api_client.post(
        "/api/orders",
        headers=trader_headers,
        json={"stock_id": qtech_id, "side": "BUY", "order_type": "LIMIT", "time_in_force": "DAY", "quantity": 2, "limit_price": 400.0},
    )
    assert r_day_ord.status_code == 201
    day_oid = r_day_ord.json()["order_id"]
    assert live_api_client.get("/api/wallet", headers=trader_headers).json()["reserved_balance"] == pytest.approx(800.0, abs=0.01)

    r_eod = live_api_client.post("/api/admin/eod", headers=admin_headers)
    assert r_eod.status_code == 200
    assert r_eod.json()["expired_day_orders"] >= 1
    assert r_eod.json()["snapshots_taken"] >= 4

    assert live_api_client.get("/api/wallet", headers=trader_headers).json()["reserved_balance"] == pytest.approx(0.0, abs=0.01)
    assert live_api_client.get(f"/api/orders/{day_oid}", headers=trader_headers).json()["status"] == "CANCELLED"
    r_hist = live_api_client.get("/api/portfolio/history", headers=trader_headers)
    assert r_hist.status_code == 200
    assert len(r_hist.json()["items"]) >= 1

    # Soft-delist company
    r_del = live_api_client.delete(f"/api/admin/companies/{co_id}", headers=admin_headers)
    assert r_del.status_code == 200
    assert r_del.json()["is_listed"] is False


def test_demo_queries_008_all_execute_cleanly(mysql_test_engine):
    seed_all(mysql_test_engine)
    sql_path = Path(__file__).resolve().parents[1] / "db" / "sql" / "008_demo_queries.sql"
    stmts = parse_sql_statements(sql_path.read_text(encoding="utf-8"))
    assert len(stmts) == 14

    with mysql_test_engine.connect() as conn:
        for idx, stmt in enumerate(stmts, start=1):
            res = conn.execute(text(stmt))
            rows = res.fetchall()
            assert isinstance(rows, list), f"Demo query #{idx} failed to return rows"
