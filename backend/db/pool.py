"""SQLAlchemy Core connection pool, health checks, and deadlock retry helpers."""

from __future__ import annotations

import logging
import time
from contextlib import contextmanager
from typing import Any, Callable, Dict, Iterator, Optional, TypeVar

from fastapi import HTTPException

from db.config import DBSettings, get_settings

logger = logging.getLogger("bearbull.db.pool")

T = TypeVar("T")

try:
    import pymysql
    from sqlalchemy import create_engine, event, text
    from sqlalchemy.engine import Connection, Engine
    from sqlalchemy.exc import IntegrityError, OperationalError, SQLAlchemyError
    DB_ERRORS = (SQLAlchemyError, pymysql.MySQLError)
    INTEGRITY_ERRORS = (IntegrityError, pymysql.IntegrityError)
    _HAS_SQLALCHEMY = True
except ImportError:  # pragma: no cover
    pymysql = None  # type: ignore
    create_engine = None  # type: ignore
    event = None  # type: ignore
    text = None  # type: ignore
    Connection = Any  # type: ignore
    Engine = Any  # type: ignore
    IntegrityError = Exception  # type: ignore
    OperationalError = Exception  # type: ignore
    SQLAlchemyError = Exception  # type: ignore
    DB_ERRORS = (Exception,)  # type: ignore
    INTEGRITY_ERRORS = (Exception,)  # type: ignore
    _HAS_SQLALCHEMY = False


class DBUnavailableError(RuntimeError):
    """Raised when DB is disabled or unreachable."""


class DatabaseManager:
    """Manages SQLAlchemy Core engine lifecycle safely behind BEARBULL_DB_ENABLED."""

    def __init__(self, settings: Optional[DBSettings] = None):
        self.settings = settings or get_settings()
        self._engine: Optional[Engine] = None
        self._last_error: Optional[str] = None

    @property
    def enabled(self) -> bool:
        return self.settings.db_enabled

    @property
    def engine(self) -> Optional[Engine]:
        return self._engine

    def init_engine(self) -> Optional[Engine]:
        """Initializes the SQLAlchemy engine if DB is enabled. Never raises on failure."""
        self.settings = get_settings()
        if not self.settings.db_enabled:
            self._engine = None
            self._last_error = None
            return None

        if not _HAS_SQLALCHEMY:
            self._last_error = "SQLAlchemy/PyMySQL not installed"
            logger.warning("BEARBULL_DB_ENABLED=true but SQLAlchemy is unavailable.")
            return None

        if self._engine is not None:
            return self._engine

        try:
            eng = create_engine(
                self.settings.sqlalchemy_url,
                pool_pre_ping=True,
                pool_recycle=1800,
                pool_size=10,
                max_overflow=20,
                future=True,
            )

            @event.listens_for(eng, "connect")
            def _on_connect(dbapi_conn, _connection_record):  # pragma: no cover
                cur = dbapi_conn.cursor()
                try:
                    cur.execute("SET time_zone = '+00:00'")
                    cur.execute(
                        "SET SESSION sql_mode = "
                        "'STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,"
                        "ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'"
                    )
                finally:
                    cur.close()

            self._engine = eng
            self._last_error = None
            return self._engine
        except Exception as exc:  # pragma: no cover
            self._last_error = str(exc)
            logger.warning("Failed to create MySQL engine: %s", exc)
            self._engine = None
            return None

    def dispose(self) -> None:
        if self._engine is not None:
            try:
                self._engine.dispose()
            except Exception:
                pass
            self._engine = None

    def health_check(self) -> Dict[str, Any]:
        """Checks database connectivity without raising."""
        settings = get_settings()
        self.settings = settings
        if not settings.db_enabled:
            return {
                "enabled": False,
                "connected": False,
                "status": "disabled",
                "message": "Database layer is disabled (BEARBULL_DB_ENABLED=false)",
            }

        eng = self._engine or self.init_engine()
        if eng is None:
            return {
                "enabled": True,
                "connected": False,
                "status": "unavailable",
                "message": self._last_error or "Database engine could not be initialized",
            }

        try:
            t0 = time.perf_counter()
            with eng.connect() as conn:
                ver = conn.execute(text("SELECT VERSION()")).scalar()
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            self._last_error = None
            return {
                "enabled": True,
                "connected": True,
                "status": "ok",
                "mysql_version": str(ver),
                "database": settings.mysql_database,
                "latency_ms": latency_ms,
            }
        except Exception as exc:
            self._last_error = str(exc)
            return {
                "enabled": True,
                "connected": False,
                "status": "unreachable",
                "message": f"MySQL unreachable: {exc}",
            }

    @contextmanager
    def connection(self) -> Iterator[Connection]:
        """Yields an open SQLAlchemy Connection or raises DBUnavailableError."""
        if not get_settings().db_enabled:
            raise DBUnavailableError("Database layer is disabled (BEARBULL_DB_ENABLED=false)")
        eng = self._engine or self.init_engine()
        if eng is None:
            raise DBUnavailableError(self._last_error or "Database engine unavailable")
        try:
            with eng.connect() as conn:
                yield conn
        except OperationalError as exc:
            raise DBUnavailableError(f"MySQL connection failed: {exc}") from exc

    @contextmanager
    def transaction(self) -> Iterator[Connection]:
        """Yields a transactional SQLAlchemy Connection with automatic commit/rollback."""
        if not get_settings().db_enabled:
            raise DBUnavailableError("Database layer is disabled (BEARBULL_DB_ENABLED=false)")
        eng = self._engine or self.init_engine()
        if eng is None:
            raise DBUnavailableError(self._last_error or "Database engine unavailable")
        try:
            with eng.begin() as conn:
                yield conn
        except OperationalError as exc:
            if _is_deadlock(exc):
                raise
            raise DBUnavailableError(f"MySQL transaction failed: {exc}") from exc


def _is_deadlock(exc: BaseException) -> bool:
    orig = getattr(exc, "orig", None)
    args = getattr(orig, "args", ()) if orig is not None else getattr(exc, "args", ())
    return bool(args and args[0] == 1213)


def extract_mysql_error(exc: BaseException) -> tuple[int | None, str]:
    """Extracts (errno, message) from a SQLAlchemy/PyMySQL exception."""
    orig = getattr(exc, "orig", None)
    args = getattr(orig, "args", ()) if orig is not None else getattr(exc, "args", ())
    if len(args) >= 2 and isinstance(args[0], int):
        return args[0], str(args[1])
    return None, str(exc)


def run_with_deadlock_retry(fn: Callable[[], T], max_retries: int = 1) -> T:
    """Executes `fn` and retries once on MySQL deadlock (error 1213)."""
    attempt = 0
    while True:
        try:
            return fn()
        except DB_ERRORS as exc:
            if _is_deadlock(exc) and attempt < max_retries:
                attempt += 1
                time.sleep(0.01 * attempt)
                continue
            raise


db_manager = DatabaseManager()


def require_db() -> DatabaseManager:
    """FastAPI dependency returning active DatabaseManager or raising HTTP 503."""
    settings = get_settings()
    if not settings.db_enabled:
        raise HTTPException(
            status_code=503,
            detail="Database layer is disabled (set BEARBULL_DB_ENABLED=true to enable).",
        )
    health = db_manager.health_check()
    if not health.get("connected"):
        raise HTTPException(
            status_code=503,
            detail=health.get("message") or "MySQL database is unreachable.",
        )
    return db_manager
