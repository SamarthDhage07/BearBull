"""Phase 2 tests: auth, JWT, rate limiting, wallet procedures, triggers, and ledger reconciliation."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

import api
from db.auth import login_rate_limiter
from db.migrate import apply_migrations
from db.pool import db_manager


def test_auth_and_wallet_return_503_when_db_disabled(monkeypatch):
    monkeypatch.setenv("BEARBULL_DB_ENABLED", "false")
    db_manager.dispose()
    with TestClient(api.app) as client:
        r1 = client.post("/api/auth/register", json={"username": "u1", "email": "u1@x.com", "password": "secret123"})
        assert r1.status_code == 503
        r2 = client.get("/api/wallet")
        assert r2.status_code == 503


def test_register_login_change_password_and_wallet_lifecycle(live_api_client: TestClient, mysql_test_engine):
    # Register trader
    r_reg = live_api_client.post(
        "/api/auth/register",
        json={"username": "alice", "email": "alice@bearbull.in", "password": "Password123!"},
    )
    assert r_reg.status_code == 201, r_reg.text
    reg_body = r_reg.json()
    assert reg_body["wallet_balance"] == 100000.0
    assert reg_body["user"]["role"] == "TRADER"
    token = reg_body["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Duplicate register -> 409
    r_dup = live_api_client.post(
        "/api/auth/register",
        json={"username": "alice", "email": "alice2@bearbull.in", "password": "Password123!"},
    )
    assert r_dup.status_code == 409

    # /me
    r_me = live_api_client.get("/api/auth/me", headers=headers)
    assert r_me.status_code == 200
    assert r_me.json()["username"] == "alice"

    # Change password & re-login
    r_cp = live_api_client.post(
        "/api/auth/change-password",
        headers=headers,
        json={"current_password": "Password123!", "new_password": "NewPassword456!"},
    )
    assert r_cp.status_code == 200

    r_login_old = live_api_client.post(
        "/api/auth/login",
        json={"username": "alice", "password": "Password123!"},
    )
    assert r_login_old.status_code == 401

    r_login_new = live_api_client.post(
        "/api/auth/login",
        json={"username": "alice", "password": "NewPassword456!"},
    )
    assert r_login_new.status_code == 200
    new_headers = {"Authorization": f"Bearer {r_login_new.json()['access_token']}"}

    # Deposit & withdraw
    r_dep = live_api_client.post(
        "/api/wallet/deposit",
        headers=new_headers,
        json={"amount": 25000.0, "description": "UPI top-up"},
    )
    assert r_dep.status_code == 200
    assert r_dep.json()["balance"] == 125000.0

    r_wd = live_api_client.post(
        "/api/wallet/withdraw",
        headers=new_headers,
        json={"amount": 10000.0, "description": "Bank transfer"},
    )
    assert r_wd.status_code == 200
    assert r_wd.json()["balance"] == 115000.0
    assert r_wd.json()["available_balance"] == 115000.0

    # Over-withdrawal rejected by sp_wallet_withdraw
    r_over = live_api_client.post(
        "/api/wallet/withdraw",
        headers=new_headers,
        json={"amount": 999999.0},
    )
    assert r_over.status_code == 400
    assert "insufficient" in r_over.json()["detail"].lower()

    # Wallet statement & ledger reconciliation
    r_tx = live_api_client.get("/api/wallet/transactions", headers=new_headers)
    assert r_tx.status_code == 200
    tx_body = r_tx.json()
    assert tx_body["total"] == 3  # signup bonus + deposit + withdrawal
    assert tx_body["items"][0]["running_ledger_balance"] == 115000.0

    with mysql_test_engine.connect() as conn:
        uid = reg_body["user"]["user_id"]
        bal = conn.execute(text("SELECT balance FROM wallets WHERE user_id = :uid"), {"uid": uid}).scalar()
        ledger_sum = conn.execute(
            text(
                "SELECT COALESCE(SUM(wt.amount), 0) FROM wallet_transactions wt "
                "INNER JOIN wallets w ON w.wallet_id = wt.wallet_id WHERE w.user_id = :uid"
            ),
            {"uid": uid},
        ).scalar()
        assert float(bal) == float(ledger_sum) == 115000.0
        avail = conn.execute(text("SELECT fn_available_balance(:uid)"), {"uid": uid}).scalar()
        assert float(avail) == 115000.0

        # Trigger: audit_log recorded wallet updates
        audit_cnt = conn.execute(
            text("SELECT COUNT(*) FROM audit_log WHERE table_name = 'wallets'")
        ).scalar()
        assert audit_cnt >= 2

        # Trigger: hard-delete user with history is blocked
        with pytest.raises(Exception):
            with mysql_test_engine.begin() as tx_conn:
                tx_conn.execute(text("DELETE FROM users WHERE user_id = :uid"), {"uid": uid})


def test_wallet_triggers_block_negative_and_excess_reserved(mysql_test_engine):
    apply_migrations(mysql_test_engine, max_prefix="006")
    with mysql_test_engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (username, email, password_hash, role) "
                "VALUES ('bob_trig', 'bob_trig@bearbull.in', 'h', 'TRADER')"
            )
        )
        uid = conn.execute(text("SELECT LAST_INSERT_ID()")).scalar()

    with pytest.raises(Exception):
        with mysql_test_engine.begin() as conn:
            conn.execute(text("UPDATE wallets SET balance = -1 WHERE user_id = :uid"), {"uid": uid})

    with pytest.raises(Exception):
        with mysql_test_engine.begin() as conn:
            conn.execute(
                text("UPDATE wallets SET reserved_balance = balance + 1 WHERE user_id = :uid"),
                {"uid": uid},
            )


def test_login_rate_limiter_enforces_429(live_api_client: TestClient):
    login_rate_limiter._attempts.clear()
    for _ in range(10):
        r = live_api_client.post("/api/auth/login", json={"username": "nobody_rl", "password": "bad"})
        assert r.status_code == 401
    r_blocked = live_api_client.post("/api/auth/login", json={"username": "nobody_rl", "password": "bad"})
    assert r_blocked.status_code == 429
    login_rate_limiter._attempts.clear()
