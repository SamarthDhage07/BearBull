"""Idempotent seeder for demo users and deterministic 1-year daily OHLCV history."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import math
import random
from typing import List, Optional, Tuple

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine

from db.auth import hash_password
from db.config import get_settings
from db.migrate import apply_migrations, ensure_database_exists


DEMO_USERS: List[Tuple[str, str, str, str]] = [
    ("admin", "admin@bearbull.in", "Admin@12345", "ADMIN"),
    ("trader1", "trader1@bearbull.in", "Trader@12345", "TRADER"),
    ("trader2", "trader2@bearbull.in", "Trader@12345", "TRADER"),
    ("trader3", "trader3@bearbull.in", "Trader@12345", "TRADER"),
]


def seed_demo_users(engine: Engine) -> int:
    """Creates demo ADMIN and TRADER accounts idempotently via sp_register_user."""
    created = 0
    raw = engine.raw_connection()
    try:
        cur = raw.cursor()
        try:
            for username, email, plain_pw, role in DEMO_USERS:
                cur.execute("SELECT user_id FROM users WHERE username = %s LIMIT 1", (username,))
                if cur.fetchone() is not None:
                    continue
                pw_hash = hash_password(plain_pw)
                cur.execute(
                    "CALL sp_register_user(%s, %s, %s, %s, @out_uid)",
                    (username, email, pw_hash, role),
                )
                created += 1
            raw.commit()
        except Exception:
            raw.rollback()
            raise
        finally:
            cur.close()
    finally:
        raw.close()
    return created


def seed_historical_ohlcv(engine: Engine, days: int = 252, seed: int = 2026) -> int:
    """
    Populates deterministic daily (`1D`) OHLCV history (~1 trading year) for any
    stock that has fewer than 30 `1D` rows, keeping `stocks` latest quotes aligned.
    """
    rng = random.Random(seed)
    inserted = 0
    today = datetime.now(timezone.utc).date()
    start_date = today - timedelta(days=int(days * 1.45))

    # Build monotonic weekday trading dates ending today
    trading_days = []
    d = start_date
    while d <= today:
        if d.weekday() < 5:
            trading_days.append(d)
        d += timedelta(days=1)
    trading_days = trading_days[-days:]

    with engine.begin() as conn:
        stocks = conn.execute(
            text("SELECT stock_id, ticker, current_price FROM stocks ORDER BY stock_id")
        ).mappings().all()

        for st in stocks:
            stock_id = st["stock_id"]
            existing_cnt = conn.execute(
                text(
                    "SELECT COUNT(*) FROM stock_price_history "
                    "WHERE stock_id = :sid AND interval_type = '1D'"
                ),
                {"sid": stock_id},
            ).scalar() or 0
            if existing_cnt >= 30:
                continue

            anchor = float(st["current_price"])
            # Start ~12% below anchor with slight random walk so path ends near anchor
            price = round(anchor * 0.88, 2)
            rows = []
            prev_close = price
            for td in trading_days:
                drift = 0.0005 + 0.001 * ((anchor - price) / max(1.0, anchor))
                ret = drift + rng.gauss(0.0, 0.014)
                open_p = max(1.0, round(price, 2))
                close_p = max(1.0, round(open_p * math.exp(ret), 2))
                wick_up = abs(rng.gauss(0.0, 0.008)) * max(open_p, close_p)
                wick_dn = abs(rng.gauss(0.0, 0.008)) * max(open_p, close_p)
                high_p = round(max(open_p, close_p) + wick_up, 2)
                low_p = max(0.5, round(min(open_p, close_p) - wick_dn, 2))
                vol = round(rng.uniform(40000, 320000), 2)
                t_count = rng.randint(120, 1400)
                bucket_dt = datetime(td.year, td.month, td.day, 0, 0, 0)
                rows.append(
                    {
                        "stock_id": stock_id,
                        "interval_type": "1D",
                        "bucket_start": bucket_dt,
                        "open": open_p,
                        "high": high_p,
                        "low": low_p,
                        "close": close_p,
                        "volume": vol,
                        "trade_count": t_count,
                    }
                )
                prev_close = price
                price = close_p

            conn.execute(
                text(
                    """
                    INSERT IGNORE INTO stock_price_history (
                        stock_id, run_id, interval_type, bucket_start, sim_ts_ns,
                        open, high, low, close, volume, trade_count
                    )
                    VALUES (
                        :stock_id, NULL, :interval_type, :bucket_start, NULL,
                        :open, :high, :low, :close, :volume, :trade_count
                    )
                    """
                ),
                rows,
            )
            last = rows[-1]
            conn.execute(
                text(
                    """
                    UPDATE stocks
                       SET current_price = :curr,
                           prev_close = :prev,
                           day_open = :open,
                           day_high = :high,
                           day_low = :low,
                           day_volume = :vol
                     WHERE stock_id = :sid
                    """
                ),
                {
                    "curr": last["close"],
                    "prev": prev_close,
                    "open": last["open"],
                    "high": last["high"],
                    "low": last["low"],
                    "vol": last["volume"],
                    "sid": stock_id,
                },
            )
            inserted += len(rows)

    return inserted


def seed_all(engine: Optional[Engine] = None) -> dict:
    """Runs migrations 001-007, demo user seeding, and 1-year OHLCV seeding."""
    own_engine = engine is None
    if own_engine:
        settings = get_settings()
        ensure_database_exists(settings)
        engine = create_engine(settings.sqlalchemy_url, future=True)

    try:
        applied = apply_migrations(engine, max_prefix="007")
        users_created = seed_demo_users(engine)
        candles_inserted = seed_historical_ohlcv(engine)
        return {
            "migrations_applied": applied,
            "users_created": users_created,
            "candles_inserted": candles_inserted,
        }
    finally:
        if own_engine:
            engine.dispose()


if __name__ == "__main__":  # pragma: no cover
    res = seed_all()
    print(f"Seed complete: {res}")
