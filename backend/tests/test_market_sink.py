"""Phase 3 tests: master data seed, market views/API, PersistenceSink, PriceFeedAdapter, circuit-breaker trigger."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi.testclient import TestClient
from sqlalchemy import text

from db.config import DBSettings
from db.feed import PriceFeedAdapter
from db.pool import db_manager
from db.seed import seed_all
from db.sink import PersistenceSink, SinkEvent


def test_seed_idempotency_and_market_endpoints(live_api_client: TestClient, mysql_test_engine):
    seed_all(mysql_test_engine)

    # Re-run must be strictly idempotent
    res2 = seed_all(mysql_test_engine)
    assert res2["users_created"] == 0
    assert res2["candles_inserted"] == 0

    with mysql_test_engine.connect() as conn:
        demo_cnt = conn.execute(
            text("SELECT COUNT(*) FROM users WHERE username IN ('admin', 'trader1', 'trader2', 'trader3')")
        ).scalar()
        assert demo_cnt == 4

    # Market endpoints
    r_stocks = live_api_client.get("/api/market/stocks")
    assert r_stocks.status_code == 200
    stocks = r_stocks.json()["items"]
    tickers = {s["ticker"] for s in stocks}
    assert {"BBX", "TATAIND", "INFOSYSX", "HDFCBK", "BHARTITEL", "SUNMED", "ITCDEV", "ICICIFIN", "LARSENENG", "DRREDDYLAB"}.issubset(tickers)
    bbx = next(s for s in stocks if s["ticker"] == "BBX")
    assert bbx["price_source"] == "ENGINE"

    r_ov = live_api_client.get("/api/market/overview")
    assert r_ov.status_code == 200
    assert len(r_ov.json()["items"]) >= 10

    r_mov = live_api_client.get("/api/market/movers?limit=3")
    assert r_mov.status_code == 200
    assert len(r_mov.json()["gainers"]) == 3
    assert len(r_mov.json()["losers"]) == 3

    r_sec = live_api_client.get("/api/market/sectors")
    assert r_sec.status_code == 200
    sector_names = {s["sector_name"] for s in r_sec.json()["items"]}
    assert {"Exchange Index", "Technology", "Financials", "Energy & Infra", "Healthcare", "Consumer"}.issubset(sector_names)

    r_search = live_api_client.get("/api/market/search?q=Tata")
    assert r_search.status_code == 200
    assert any(item["ticker"] == "TATAIND" for item in r_search.json()["items"])

    r_hist = live_api_client.get(f"/api/market/stocks/{bbx['stock_id']}/history?interval=1D")
    assert r_hist.status_code == 200
    assert len(r_hist.json()["items"]) >= 200

    r_ob = live_api_client.get(f"/api/market/stocks/{bbx['stock_id']}/orderbook")
    assert r_ob.status_code == 200
    assert r_ob.json()["ticker"] == "BBX"

    r_404 = live_api_client.get("/api/market/stocks/999999")
    assert r_404.status_code == 404


def test_persistence_sink_batching_and_queue_overflow_protection(live_api_client: TestClient, mysql_test_engine):
    sink = db_manager.sink
    assert sink is not None

    with mysql_test_engine.connect() as conn:
        sid = conn.execute(text("SELECT stock_id FROM stocks WHERE ticker = 'TATAIND'")).scalar()

    now = datetime.now(timezone.utc).replace(tzinfo=None)
    assert sink.offer(
        SinkEvent(
            kind="price_tick",
            payload={"stock_id": sid, "run_id": None, "price": 2465.0, "qty": 50.0, "executed_at": now},
            priority="normal",
        )
    )
    assert sink.flush(timeout=3.0)

    with mysql_test_engine.connect() as conn:
        curr = conn.execute(text("SELECT current_price FROM stocks WHERE stock_id = :sid"), {"sid": sid}).scalar()
        assert float(curr) == 2465.0

    # Overflow protection using tiny queue without background consumer
    small_settings = DBSettings(
        db_enabled=True,
        mysql_host="127.0.0.1",
        mysql_port=3306,
        mysql_user="u",
        mysql_password="p",
        mysql_database="d",
        database_url="",
        jwt_secret="s",
        jwt_expire_minutes=60,
        signup_bonus=100000.0,
        persist_agent_trades=False,
        sink_batch_size=10,
        sink_flush_ms=50,
        sink_queue_max=3,
        feed_enabled=False,
        feed_interval_ms=2000,
    )
    overflow_sink = PersistenceSink(db_manager, settings=small_settings)
    for i in range(5):
        overflow_sink.offer(SinkEvent(kind="price_tick", payload={"stock_id": sid, "price": 100.0 + i}, priority="normal"))
    assert overflow_sink.stats()["dropped"] == 2
    # High-priority human_fill evicts a normal item rather than dropping the human fill
    assert overflow_sink.offer(SinkEvent(kind="human_fill", payload={"order_id": 1}, priority="high")) is True
    assert overflow_sink.stats()["dropped"] == 3


def test_price_feed_adapter_and_circuit_breaker_trigger(live_api_client: TestClient, mysql_test_engine):
    seed_all(mysql_test_engine)
    sink = db_manager.sink
    feed = PriceFeedAdapter(db_manager, sink, seed=77)
    stepped = feed.step_once()
    assert stepped >= 9  # 9 seeded FEED stocks (BBX is ENGINE)
    assert sink.flush(timeout=3.0)

    # Trigger >=10% move on a stock and verify trg_stocks_after_update flags CIRCUIT_BREAKER without rejecting
    with mysql_test_engine.begin() as conn:
        row = conn.execute(
            text("SELECT stock_id, prev_close FROM stocks WHERE ticker = 'INFOSYSX'")
        ).mappings().first()
        crash_price = round(float(row["prev_close"]) * 0.85, 2)
        conn.execute(
            text("UPDATE stocks SET current_price = :p WHERE stock_id = :sid"),
            {"p": crash_price, "sid": row["stock_id"]},
        )
        events = conn.execute(
            text(
                "SELECT event_type, magnitude FROM market_events "
                "WHERE stock_id = :sid AND event_type = 'CIRCUIT_BREAKER'"
            ),
            {"sid": row["stock_id"]},
        ).mappings().all()
        assert len(events) >= 1
        assert float(events[0]["magnitude"]) >= 10.0

    r_health = live_api_client.get("/api/db/health")
    assert r_health.status_code == 200
    assert r_health.json()["sink"]["active"] is True
