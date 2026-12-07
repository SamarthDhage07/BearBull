"""Phase 8 tests: EXPLAIN index verification and SQL injection / auth hardening checks."""

from __future__ import annotations

from fastapi.testclient import TestClient
from sqlalchemy import text

from db.seed import seed_all


def test_explain_uses_indexes_for_core_queries(mysql_test_engine):
    seed_all(mysql_test_engine)

    checks = [
        (
            "order_book_depth",
            "EXPLAIN SELECT limit_price, SUM(quantity - filled_quantity) FROM orders "
            "WHERE stock_id = 1 AND status IN ('PENDING','PARTIAL') AND order_type = 'LIMIT' AND side = 'BUY' "
            "GROUP BY limit_price",
            "idx_orders_book_depth",
        ),
        (
            "history_range_scan",
            "EXPLAIN SELECT bucket_start, close FROM stock_price_history "
            "WHERE stock_id = 1 AND interval_type = '1D' AND bucket_start >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 90 DAY)",
            "uq_sph_bucket",
        ),
        (
            "my_orders",
            "EXPLAIN SELECT * FROM orders WHERE user_id = 1 ORDER BY created_at DESC LIMIT 20",
            "idx_orders_user_created",
        ),
        (
            "trade_tape",
            "EXPLAIN SELECT * FROM trades WHERE stock_id = 1 ORDER BY executed_at DESC LIMIT 50",
            "idx_trades_stock_executed",
        ),
        (
            "company_fulltext",
            "EXPLAIN SELECT company_id, name FROM companies WHERE MATCH(name, description) AGAINST('Tata' IN NATURAL LANGUAGE MODE)",
            "ft_companies_search",
        ),
    ]

    with mysql_test_engine.connect() as conn:
        for label, sql, expected_key in checks:
            row = conn.execute(text(sql)).mappings().first()
            assert row is not None, f"EXPLAIN failed for {label}"
            assert row["type"] != "ALL", f"{label} fell back to full table scan: {dict(row)}"
            assert row["key"] == expected_key, f"{label} expected key {expected_key}, got {row['key']}"


def test_parameterized_queries_resist_sql_injection(live_api_client: TestClient, mysql_test_engine):
    seed_all(mysql_test_engine)

    # SQL injection attempt on login
    r_login = live_api_client.post(
        "/api/auth/login",
        json={"username": "' OR '1'='1", "password": "' OR '1'='1"},
    )
    assert r_login.status_code == 401

    # SQL injection attempt on FULLTEXT search
    r_search = live_api_client.get("/api/market/search", params={"q": "Tata'; DROP TABLE users; --"})
    assert r_search.status_code == 200

    # Verify users table is intact
    with mysql_test_engine.connect() as conn:
        cnt = conn.execute(text("SELECT COUNT(*) FROM users")).scalar()
        assert cnt >= 4
