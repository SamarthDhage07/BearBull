"""Environment configuration for the BearBull MySQL DBMS layer."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import quote_plus

try:
    from dotenv import load_dotenv
except ImportError:  # pragma: no cover - optional if dotenv not installed when DB disabled
    load_dotenv = None


def _load_env_files() -> None:
    if load_dotenv is None:
        return
    repo_root = Path(__file__).resolve().parents[2]
    env_path = repo_root / ".env"
    if env_path.exists():
        load_dotenv(env_path, override=False)


_load_env_files()


def _parse_bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class DBSettings:
    """Configuration values loaded strictly from environment variables."""

    db_enabled: bool
    mysql_host: str
    mysql_port: int
    mysql_user: str
    mysql_password: str
    mysql_database: str
    database_url: str
    jwt_secret: str
    jwt_expire_minutes: int
    signup_bonus: float
    persist_agent_trades: bool
    sink_batch_size: int
    sink_flush_ms: int
    sink_queue_max: int
    feed_enabled: bool
    feed_interval_ms: int

    @property
    def sqlalchemy_url(self) -> str:
        if self.database_url:
            return self.database_url
        user = quote_plus(self.mysql_user)
        pwd = quote_plus(self.mysql_password)
        return (
            f"mysql+pymysql://{user}:{pwd}@{self.mysql_host}:{self.mysql_port}"
            f"/{self.mysql_database}?charset=utf8mb4"
        )

    @property
    def server_url_without_db(self) -> str:
        user = quote_plus(self.mysql_user)
        pwd = quote_plus(self.mysql_password)
        return f"mysql+pymysql://{user}:{pwd}@{self.mysql_host}:{self.mysql_port}/?charset=utf8mb4"


def get_settings() -> DBSettings:
    """Reads current environment variables into an immutable DBSettings instance."""
    return DBSettings(
        db_enabled=_parse_bool(os.getenv("BEARBULL_DB_ENABLED"), default=False),
        mysql_host=os.getenv("MYSQL_HOST", "127.0.0.1"),
        mysql_port=int(os.getenv("MYSQL_PORT", "3306")),
        mysql_user=os.getenv("MYSQL_USER", "root"),
        mysql_password=os.getenv("MYSQL_PASSWORD", ""),
        mysql_database=os.getenv("MYSQL_DATABASE", "bearbull"),
        database_url=os.getenv("DATABASE_URL", "").strip(),
        jwt_secret=os.getenv("JWT_SECRET", "bearbull-dev-jwt-secret-change-in-prod"),
        jwt_expire_minutes=int(os.getenv("JWT_EXPIRE_MINUTES", "120")),
        signup_bonus=float(os.getenv("SIGNUP_BONUS", "100000.0")),
        persist_agent_trades=_parse_bool(os.getenv("PERSIST_AGENT_TRADES"), default=False),
        sink_batch_size=max(1, int(os.getenv("DB_SINK_BATCH_SIZE", "100"))),
        sink_flush_ms=max(25, int(os.getenv("DB_SINK_FLUSH_MS", "250"))),
        sink_queue_max=max(100, int(os.getenv("DB_SINK_QUEUE_MAX", "10000"))),
        feed_enabled=_parse_bool(os.getenv("BEARBULL_FEED_ENABLED"), default=True),
        feed_interval_ms=max(200, int(os.getenv("BEARBULL_FEED_INTERVAL_MS", "2000"))),
    )
