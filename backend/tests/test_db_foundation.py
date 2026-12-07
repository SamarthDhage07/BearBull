"""Phase 1 tests: config, SQL delimiter parser, health endpoint, HTTP 503 guard, and schema migrations."""

from __future__ import annotations

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

import api
from db.config import get_settings
from db.migrate import apply_migrations, parse_sql_statements
from db.pool import db_manager, require_db


def test_parse_sql_statements_handles_delimiter_and_comments():
    sql = """
    -- leading comment
    CREATE TABLE t (id INT PRIMARY KEY);
    DELIMITER $$
    CREATE TRIGGER trg_t AFTER INSERT ON t
    FOR EACH ROW
    BEGIN
        INSERT INTO audit VALUES ('t;semi', NEW.id);
    END$$
    DELIMITER ;
    SELECT 1;
    """
    stmts = parse_sql_statements(sql)
    assert len(stmts) == 3
    assert stmts[0].startswith("CREATE TABLE t")
    assert "INSERT INTO audit VALUES ('t;semi', NEW.id);" in stmts[1]
    assert stmts[2] == "SELECT 1"


def test_db_health_and_require_db_when_disabled(monkeypatch):
    monkeypatch.setenv("BEARBULL_DB_ENABLED", "false")
    db_manager.dispose()
    assert get_settings().db_enabled is False

    with TestClient(api.app) as client:
        res = client.get("/api/db/health")
        assert res.status_code == 200
        body = res.json()
        assert body["enabled"] is False
        assert body["connected"] is False
        assert body["status"] == "disabled"
        assert "sink" in body

    probe_app = FastAPI()

    @probe_app.get("/probe")
    def _probe(_=Depends(require_db)):
        return {"ok": True}

    with TestClient(probe_app) as client:
        r = client.get("/probe")
        assert r.status_code == 503
        assert "disabled" in r.json()["detail"].lower()


def test_require_db_returns_503_when_mysql_unreachable(monkeypatch):
    monkeypatch.setenv("BEARBULL_DB_ENABLED", "true")
    monkeypatch.setenv("MYSQL_HOST", "127.0.0.1")
    monkeypatch.setenv("MYSQL_PORT", "39999")
    monkeypatch.setenv("DATABASE_URL", "")
    db_manager.dispose()

    probe_app = FastAPI()

    @probe_app.get("/probe")
    def _probe(_=Depends(require_db)):
        return {"ok": True}

    with TestClient(probe_app) as client:
        r = client.get("/probe")
        assert r.status_code == 503
        assert "unreachable" in r.json()["detail"].lower()

    db_manager.dispose()


def test_migrations_001_002_apply_and_are_idempotent(mysql_test_engine):
    apply_migrations(mysql_test_engine, max_prefix="002")
    applied_second = apply_migrations(mysql_test_engine, max_prefix="002")
    assert applied_second == []

    with mysql_test_engine.connect() as conn:
        migrated = {
            row[0]
            for row in conn.execute(text("SELECT filename FROM schema_migrations")).fetchall()
        }
        assert {"001_schema.sql", "002_constraints_indexes.sql"}.issubset(migrated)

    with mysql_test_engine.connect() as conn:
        tables = {
            row[0]
            for row in conn.execute(text("SHOW TABLES")).fetchall()
        }
        expected_tables = {
            "app_config",
            "users",
            "wallets",
            "wallet_transactions",
            "sectors",
            "companies",
            "stocks",
            "simulation_runs",
            "stock_price_history",
            "dividends",
            "portfolios",
            "holdings",
            "orders",
            "trades",
            "agent_types",
            "agents",
            "agent_pnl_snapshots",
            "market_events",
            "portfolio_snapshots",
            "audit_log",
            "schema_migrations",
        }
        assert expected_tables.issubset(tables)


def test_schema_check_and_fk_constraints_reject_invalid_rows(mysql_test_engine):
    apply_migrations(mysql_test_engine, max_prefix="002")

    # FK violation: wallet for non-existent user
    with pytest.raises(IntegrityError):
        with mysql_test_engine.begin() as conn:
            conn.execute(text("INSERT INTO wallets (user_id, balance) VALUES (999999, 100.0000)"))

    # Create valid user + sector + company + stock for remaining constraint checks
    with mysql_test_engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (username, email, password_hash, role) "
                "VALUES ('chk_user', 'chk@example.com', 'hash', 'TRADER')"
            )
        )
        uid = conn.execute(text("SELECT LAST_INSERT_ID()")).scalar()
        conn.execute(text("INSERT INTO sectors (name) VALUES ('ConstraintTestSector')"))
        sid_sec = conn.execute(text("SELECT LAST_INSERT_ID()")).scalar()
        conn.execute(
            text(
                "INSERT INTO companies (name, sector_id, listed_on) "
                "VALUES ('ConstraintCo', :sec_id, '2024-01-01')"
            ),
            {"sec_id": sid_sec},
        )
        cid = conn.execute(text("SELECT LAST_INSERT_ID()")).scalar()
        conn.execute(
            text(
                "INSERT INTO stocks (company_id, ticker, current_price, prev_close, day_open, day_high, day_low) "
                "VALUES (:cid, 'CHKTEST', 100, 100, 100, 100, 100)"
            ),
            {"cid": cid},
        )
        stock_id = conn.execute(text("SELECT LAST_INSERT_ID()")).scalar()

    # CHECK violation: negative wallet balance
    with pytest.raises(Exception):
        with mysql_test_engine.begin() as conn:
            conn.execute(
                text("INSERT INTO wallets (user_id, balance, reserved_balance) VALUES (:uid, -10.0, 0.0)"),
                {"uid": uid},
            )

    # CHECK violation: reserved_balance > balance
    with pytest.raises(Exception):
        with mysql_test_engine.begin() as conn:
            conn.execute(
                text("INSERT INTO wallets (user_id, balance, reserved_balance) VALUES (:uid, 50.0, 60.0)"),
                {"uid": uid},
            )

    # CHECK violation: LIMIT order without limit_price
    with pytest.raises(Exception):
        with mysql_test_engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO orders (user_id, stock_id, side, order_type, quantity, limit_price) "
                    "VALUES (:uid, :sid, 'BUY', 'LIMIT', 10, NULL)"
                ),
                {"uid": uid, "sid": stock_id},
            )

    # CHECK violation: trade with both buy_order_id and sell_order_id NULL
    with pytest.raises(Exception):
        with mysql_test_engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO trades (stock_id, price, quantity) VALUES (:sid, 100.0, 1.0)"
                ),
                {"sid": stock_id},
            )
