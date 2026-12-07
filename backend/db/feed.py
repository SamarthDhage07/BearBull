"""Path B PriceFeedAdapter: seeded mean-reverting/GBM process for FEED-driven stocks."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import logging
import math
import random
from typing import Callable, Dict, Optional

from sqlalchemy import text

from db.config import get_settings
from db.pool import DatabaseManager
from db.sink import PersistenceSink, SinkEvent

logger = logging.getLogger("bearbull.db.feed")


class PriceFeedAdapter:
    """
    Advances FEED-driven stocks (`stocks.price_source = 'FEED'`) using a deterministic
    seeded mean-reverting geometric Brownian motion step and pushes ticks through PersistenceSink.
    """

    def __init__(
        self,
        db: DatabaseManager,
        sink: PersistenceSink,
        seed: int = 1007,
        on_price_update: Optional[Callable[[int, float], None]] = None,
    ):
        self.db = db
        self.sink = sink
        self.rng = random.Random(seed)
        self._anchors: Dict[int, float] = {}
        self._prices: Dict[int, float] = {}
        self._on_price_update = on_price_update
        self._task: Optional[asyncio.Task] = None
        self._running = False

    def set_price_callback(self, callback: Optional[Callable[[int, float], None]]) -> None:
        self._on_price_update = callback

    def step_once(self) -> int:
        """
        Advances every active FEED stock by one tick and offers a `price_tick` event to the sink.
        Returns the number of stocks stepped.
        """
        if not get_settings().db_enabled:
            return 0

        try:
            with self.db.connection() as conn:
                rows = conn.execute(
                    text(
                        "SELECT stock_id, tick_size, current_price, prev_close "
                        "FROM stocks WHERE price_source = 'FEED' AND is_active = 1"
                    )
                ).mappings().all()
        except Exception as exc:
            logger.debug("PriceFeedAdapter query skipped: %s", exc)
            return 0

        now = datetime.now(timezone.utc).replace(tzinfo=None)
        count = 0
        for row in rows:
            sid = int(row["stock_id"])
            tick_size = float(row["tick_size"] or 0.05)
            curr = self._prices.get(sid, float(row["current_price"]))
            anchor = self._anchors.setdefault(sid, float(row["prev_close"] or curr))

            # Mean-reverting log-return step
            theta = 0.03
            sigma = 0.0025
            drift = theta * ((anchor - curr) / max(1.0, anchor))
            new_raw = max(tick_size, curr * math.exp(drift + self.rng.gauss(0.0, sigma)))
            # Snap to tick_size
            new_price = round(round(new_raw / tick_size) * tick_size, 4)
            qty = round(self.rng.uniform(10.0, 250.0), 2)

            self._prices[sid] = new_price
            self.sink.offer(
                SinkEvent(
                    kind="price_tick",
                    payload={
                        "stock_id": sid,
                        "run_id": None,
                        "price": new_price,
                        "qty": qty,
                        "executed_at": now,
                        "sim_ts_ns": None,
                    },
                    priority="normal",
                )
            )
            if self._on_price_update is not None:
                try:
                    self._on_price_update(sid, new_price)
                except Exception as exc:
                    logger.warning("PriceFeedAdapter callback error for stock %s: %s", sid, exc)
            count += 1

        return count

    def start(self, interval_ms: Optional[int] = None) -> None:
        if self._running:
            return
        ms = interval_ms or get_settings().feed_interval_ms
        self._running = True
        self._task = asyncio.create_task(self._loop(ms))

    async def stop(self) -> None:
        self._running = False
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    async def _loop(self, interval_ms: int) -> None:
        try:
            while self._running:
                await asyncio.sleep(interval_ms / 1000.0)
                if not self._running:
                    break
                await asyncio.to_thread(self.step_once)
        except asyncio.CancelledError:
            pass
