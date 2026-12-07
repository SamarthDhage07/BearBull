"""Shared pytest fixtures for BearBull backend and MySQL DBMS tests."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Iterator
from urllib.parse import quote_plus

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import db.config  # noqa: E402,F401  (loads repo-root .env before reading TEST_MYSQL_*)

BASELINE_PATH = Path(__file__).resolve().parent / "baseline" / "baseline_snapshot.json"


@pytest.fixture(scope="session")
def baseline_snapshot() -> dict:
    return json.loads(BASELINE_PATH.read_text(encoding="utf-8"))


def _get_test_db_config() -> dict:
    host = os.getenv("TEST_MYSQL_HOST", os.getenv("MYSQL_HOST", "127.0.0.1"))
    port = int(os.getenv("TEST_MYSQL_PORT", os.getenv("MYSQL_PORT", "3306")))
    user = os.getenv("TEST_MYSQL_USER", os.getenv("MYSQL_USER", "root"))
    password = os.getenv("TEST_MYSQL_PASSWORD", os.getenv("MYSQL_PASSWORD", ""))
    db_name = os.getenv("TEST_MYSQL_DATABASE", "bearbull_test")
    if not db_name.endswith("_test"):
        raise RuntimeError(f"Refusing to run destructive test fixture against non-test DB '{db_name}'")
    return {"host": host, "port": port, "user": user, "password": password, "database": db_name}


@pytest.fixture(scope="session")
def mysql_test_engine() -> Iterator[Engine]:
    """
    Provides a disposable MySQL test database engine (`bearbull_test`).
    Drops and recreates `bearbull_test` at session start so tests never touch dev data.
    """
    test_url = os.getenv("TEST_DATABASE_URL", "").strip()
    cfg = _get_test_db_config()
    u = quote_plus(cfg["user"])
    p = quote_plus(cfg["password"])
    server_url = f"mysql+pymysql://{u}:{p}@{cfg['host']}:{cfg['port']}/?charset=utf8mb4"
    db_url = test_url or (
        f"mysql+pymysql://{u}:{p}@{cfg['host']}:{cfg['port']}/{cfg['database']}?charset=utf8mb4"
    )

    try:
        admin_eng = create_engine(server_url, future=True)
        with admin_eng.begin() as conn:
            conn.execute(text(f"DROP DATABASE IF EXISTS `{cfg['database']}`"))
            conn.execute(
                text(
                    f"CREATE DATABASE `{cfg['database']}` "
                    "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
                )
            )
        admin_eng.dispose()
    except Exception as exc:
        pytest.fail(
            f"MySQL test server unreachable at {cfg['host']}:{cfg['port']} as user '{cfg['user']}': {exc}. "
            "Provide valid test credentials via TEST_MYSQL_USER / TEST_MYSQL_PASSWORD (or .env) or start docker-compose mysql."
        )

    eng = create_engine(db_url, pool_pre_ping=True, future=True)
    try:
        yield eng
    finally:
        eng.dispose()


@pytest.fixture
def live_api_client(mysql_test_engine: Engine, monkeypatch):
    """FastAPI TestClient wired to the disposable `bearbull_test` database."""
    from fastapi.testclient import TestClient
    import api
    from db.migrate import apply_migrations
    from db.pool import db_manager

    cfg = _get_test_db_config()
    monkeypatch.setenv("BEARBULL_DB_ENABLED", "true")
    monkeypatch.setenv("MYSQL_HOST", cfg["host"])
    monkeypatch.setenv("MYSQL_PORT", str(cfg["port"]))
    monkeypatch.setenv("MYSQL_USER", cfg["user"])
    monkeypatch.setenv("MYSQL_PASSWORD", cfg["password"])
    monkeypatch.setenv("MYSQL_DATABASE", cfg["database"])
    monkeypatch.setenv("DATABASE_URL", "")
    monkeypatch.setenv("JWT_SECRET", "test-secret-key-for-pytest-32chars!")
    monkeypatch.setenv("BEARBULL_FEED_ENABLED", "false")

    db_manager.dispose()
    apply_migrations(mysql_test_engine, max_prefix="007")

    with TestClient(api.app) as client:
        yield client

    db_manager.dispose()
