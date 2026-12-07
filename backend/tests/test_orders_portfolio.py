"""Phase 4 tests: orders, trades, P&L accuracy, triggers, concurrency, and financial conservation."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from db.pool import db_manager
from db.repo import trading as trading_repo
from db.seed import seed_all


def _register_and_headers(client: TestClient, username: str, email: str) -> tuple[int, dict]:
    r = client.post(
        "/api/auth/register",
        json={"username": username, "email": email, "password": "Password123!"},
    )
    assert r.status_code == 201, r.text
    body = r.json()
    return body["user"]["user_id"], {"Authorization": f"Bearer {body['access_token']}"}


def test_hand_computed_pnl_and_portfolio_endpoints(live_api_client: TestClient, mysql_test_engine):
    seed_all(mysql_test_engine)
    uid, headers = _register_and_headers(live_api_client, "pnl_user", "pnl@bearbull.in")

    with mysql_test_engine.begin() as conn:
        sid = conn.execute(text("SELECT stock_id FROM stocks WHERE ticker = 'ITCDEV'")).scalar()
        conn.execute(
            text("UPDATE stocks SET current_price = 100.0000, prev_close = 100.0000 WHERE stock_id = :sid"),
            {"sid": sid},
        )

    # 1. Buy 10 @ 100
    r1 = live_api_client.post(
        "/api/orders",
        headers=headers,
        json={"stock_id": sid, "side": "BUY", "order_type": "MARKET", "quantity": 10},
    )
    assert r1.status_code == 201, r1.text
    assert r1.json()["status"] == "FILLED"

    # 2. Move price to 120 and buy 10 @ 120 -> avg_buy_price = 110.00
    with mysql_test_engine.begin() as conn:
        conn.execute(text("UPDATE stocks SET current_price = 120.0000 WHERE stock_id = :sid"), {"sid": sid})
    r2 = live_api_client.post(
        "/api/orders",
        headers=headers,
        json={"stock_id": sid, "side": "BUY", "order_type": "MARKET", "quantity": 10},
    )
    assert r2.status_code == 201
    assert r2.json()["status"] == "FILLED"

    # 3. Move price to 140 and sell 5 -> realized_pnl = (140 - 110) * 5 = +150.00
    with mysql_test_engine.begin() as conn:
        conn.execute(text("UPDATE stocks SET current_price = 140.0000 WHERE stock_id = :sid"), {"sid": sid})
    r3 = live_api_client.post(
        "/api/orders",
        headers=headers,
        json={"stock_id": sid, "side": "SELL", "order_type": "MARKET", "quantity": 5},
    )
    assert r3.status_code == 201
    assert r3.json()["status"] == "FILLED"

    # 4. Set mark price to 130 -> unrealized_pnl = (130 - 110) * 15 = +300.00
    with mysql_test_engine.begin() as conn:
        conn.execute(text("UPDATE stocks SET current_price = 130.0000 WHERE stock_id = :sid"), {"sid": sid})

    r_pnl = live_api_client.get("/api/portfolio/pnl", headers=headers)
    assert r_pnl.status_code == 200
    pnl = r_pnl.json()
    assert pnl["realized_pnl"] == pytest.approx(150.0, abs=0.01)
    assert pnl["unrealized_pnl"] == pytest.approx(300.0, abs=0.01)
    assert pnl["total_pnl"] == pytest.approx(450.0, abs=0.01)

    # Cash spent: 10*100 + 10*120 - 5*140 = 1500; cash = 100000 - 1500 = 98500
    # Equity = 98500 + 15*130 = 100450
    assert pnl["total_equity"] == pytest.approx(100450.0, abs=0.01)

    r_alloc = live_api_client.get("/api/portfolio/allocation", headers=headers)
    assert r_alloc.status_code == 200
    assert len(r_alloc.json()["by_stock"]) == 1

    r_tx = live_api_client.get("/api/transactions", headers=headers)
    assert r_tx.status_code == 200
    assert r_tx.json()["total"] == 3

    r_recent = live_api_client.get(f"/api/trades/recent?stock_id={sid}")
    assert r_recent.status_code == 200
    assert len(r_recent.json()["items"]) >= 3


def test_order_triggers_cancel_and_pair_conservation(live_api_client: TestClient, mysql_test_engine):
    seed_all(mysql_test_engine)
    buyer_id, buyer_headers = _register_and_headers(live_api_client, "pair_buyer", "pb@bearbull.in")
    seller_id, seller_headers = _register_and_headers(live_api_client, "pair_seller", "ps@bearbull.in")

    with mysql_test_engine.begin() as conn:
        sid = conn.execute(text("SELECT stock_id FROM stocks WHERE ticker = 'BBX'")).scalar()
        conn.execute(
            text("UPDATE stocks SET current_price = 100.0000, prev_close = 100.0000 WHERE stock_id = :sid"),
            {"sid": sid},
        )

    # Invalid tick alignment rejected by trg_orders_before_insert
    r_bad_tick = live_api_client.post(
        "/api/orders",
        headers=buyer_headers,
        json={"stock_id": sid, "side": "BUY", "order_type": "LIMIT", "quantity": 5, "limit_price": 100.005},
    )
    assert r_bad_tick.status_code == 400

    # Seller acquires 10 shares at 100 via market fill, then places passive SELL limit at 105
    r_seed_buy = live_api_client.post(
        "/api/orders",
        headers=seller_headers,
        json={"stock_id": sid, "side": "BUY", "order_type": "MARKET", "quantity": 10},
    )
    assert r_seed_buy.status_code == 201

    # Cannot cancel an already FILLED order
    r_cancel_filled = live_api_client.delete(f"/api/orders/{r_seed_buy.json()['order_id']}", headers=seller_headers)
    assert r_cancel_filled.status_code == 400

    # Place resting BUY limit below market (95.00), verify reservation, then cancel & verify release
    r_rest = live_api_client.post(
        "/api/orders",
        headers=buyer_headers,
        json={"stock_id": sid, "side": "BUY", "order_type": "LIMIT", "quantity": 10, "limit_price": 95.0},
    )
    assert r_rest.status_code == 201
    rest_oid = r_rest.json()["order_id"]
    assert r_rest.json()["status"] == "PENDING"
    assert live_api_client.get("/api/wallet", headers=buyer_headers).json()["reserved_balance"] == pytest.approx(950.0)

    r_cancel = live_api_client.delete(f"/api/orders/{rest_oid}", headers=buyer_headers)
    assert r_cancel.status_code == 200
    assert r_cancel.json()["status"] == "CANCELLED"
    assert live_api_client.get("/api/wallet", headers=buyer_headers).json()["reserved_balance"] == pytest.approx(0.0)

    # Human-vs-human pair execution: buyer places limit 98 (reserves 980), seller places limit 105 (reserves 10 shares)
    # Match 4 shares at 97 -> excess buyer reservation released proportionally; total cash+share value conserved
    r_b = live_api_client.post(
        "/api/orders",
        headers=buyer_headers,
        json={"stock_id": sid, "side": "BUY", "order_type": "LIMIT", "quantity": 10, "limit_price": 98.0},
    )
    r_s = live_api_client.post(
        "/api/orders",
        headers=seller_headers,
        json={"stock_id": sid, "side": "SELL", "order_type": "LIMIT", "quantity": 10, "limit_price": 105.0},
    )
    b_oid, s_oid = r_b.json()["order_id"], r_s.json()["order_id"]

    cash_before = (
        live_api_client.get("/api/wallet", headers=buyer_headers).json()["balance"]
        + live_api_client.get("/api/wallet", headers=seller_headers).json()["balance"]
    )
    trading_repo.execute_trade(db_manager, b_oid, s_oid, price=97.0, quantity=4.0)
    cash_after = (
        live_api_client.get("/api/wallet", headers=buyer_headers).json()["balance"]
        + live_api_client.get("/api/wallet", headers=seller_headers).json()["balance"]
    )
    assert cash_before == pytest.approx(cash_after, abs=0.01)

    # Ledger reconciliation for both users
    with mysql_test_engine.connect() as conn:
        for uid in (buyer_id, seller_id):
            bal = conn.execute(text("SELECT balance FROM wallets WHERE user_id = :uid"), {"uid": uid}).scalar()
            led = conn.execute(
                text(
                    "SELECT COALESCE(SUM(wt.amount), 0) FROM wallet_transactions wt "
                    "INNER JOIN wallets w ON w.wallet_id = wt.wallet_id WHERE w.user_id = :uid"
                ),
                {"uid": uid},
            ).scalar()
            assert float(bal) == pytest.approx(float(led), abs=0.0001)


def test_concurrency_prevents_double_spend_oversell_and_double_fill(live_api_client: TestClient, mysql_test_engine):
    seed_all(mysql_test_engine)
    uid, headers = _register_and_headers(live_api_client, "conc_user", "conc@bearbull.in")

    with mysql_test_engine.begin() as conn:
        sid = conn.execute(text("SELECT stock_id FROM stocks WHERE ticker = 'TATAIND'")).scalar()
        # Give price = 2000, user has 100000 -> 5 concurrent BUYs of 20 shares @ 1900 (38,000 each = 190,000 total)
        conn.execute(text("UPDATE stocks SET current_price = 2000.0000 WHERE stock_id = :sid"), {"sid": sid})

    def _try_buy(_idx: int) -> int:
        try:
            o = trading_repo.place_order(db_manager, uid, sid, "BUY", "LIMIT", "GTC", 20.0, 1900.0)
            return 1 if o["status"] in ("PENDING", "FILLED") else 0
        except Exception:
            return 0

    with ThreadPoolExecutor(max_workers=5) as ex:
        results = list(ex.map(_try_buy, range(5)))

    assert sum(results) == 2  # 2 * 38,000 = 76,000 <= 100,000; 3rd (114,000) must fail
    w = live_api_client.get("/api/wallet", headers=headers).json()
    assert w["balance"] >= 0
    assert w["reserved_balance"] == pytest.approx(76000.0, abs=0.01)

    # Buy 10 shares via MARKET, then launch 5 concurrent SELLs of 4 shares each -> at most 2 succeed (8 <= 10)
    live_api_client.post(
        "/api/orders",
        headers=headers,
        json={"stock_id": sid, "side": "BUY", "order_type": "MARKET", "quantity": 10},
    )

    def _try_sell(_idx: int) -> int:
        try:
            o = trading_repo.place_order(db_manager, uid, sid, "SELL", "LIMIT", "GTC", 4.0, 2100.0)
            return 1 if o["status"] == "PENDING" else 0
        except Exception:
            return 0

    with ThreadPoolExecutor(max_workers=5) as ex:
        sell_results = list(ex.map(_try_sell, range(5)))

    assert sum(sell_results) == 2  # 2 * 4 = 8 <= 10

    # Concurrent fills on the same 10-share open order -> at most 1 full fill succeeds
    open_buy = trading_repo.place_order(db_manager, uid, sid, "BUY", "LIMIT", "GTC", 1.0, 1800.0)

    def _try_fill(_idx: int) -> int:
        try:
            trading_repo.execute_trade(db_manager, open_buy["order_id"], None, 1800.0, 1.0)
            return 1
        except Exception:
            return 0

    with ThreadPoolExecutor(max_workers=4) as ex:
        fill_results = list(ex.map(_try_fill, range(4)))

    assert sum(fill_results) == 1
    final_order = trading_repo.get_order_by_id(db_manager, open_buy["order_id"])
    assert final_order["status"] == "FILLED"
    assert float(final_order["filled_quantity"]) == 1.0
    assert float(final_order["reserved_amount"]) == 0.0
