"""Non-blocking PersistenceSink: bounded queue + background batch writer thread."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import logging
import queue
import threading
import time
from typing import Any, Callable, Dict, List, Optional

from db.config import DBSettings, get_settings
from db.pool import DatabaseManager

logger = logging.getLogger("bearbull.db.sink")


@dataclass
class SinkEvent:
    kind: str  # 'price_tick' | 'candle' | 'agent_snapshot' | 'market_event' | 'human_fill'
    payload: Dict[str, Any]
    priority: str = "normal"  # 'normal' | 'high'


class PersistenceSink:
    """
    Asynchronous non-blocking DB persistence sink.
    Engine hot-path calls only `offer(event)`, which never blocks on MySQL I/O.
    """

    def __init__(
        self,
        db: DatabaseManager,
        settings: Optional[DBSettings] = None,
        human_fill_handler: Optional[Callable[[Dict[str, Any]], None]] = None,
    ):
        self.db = db
        self.settings = settings or get_settings()
        self._queue: queue.Queue[Optional[SinkEvent]] = queue.Queue(maxsize=self.settings.sink_queue_max)
        self._thread: Optional[threading.Thread] = None
        self._stop_event = threading.Event()
        self._flush_event = threading.Event()
        self._lock = threading.Lock()
        self._cond = threading.Condition(self._lock)
        self._in_flight = 0
        self._human_fill_handler = human_fill_handler

        self._written = 0
        self._dropped = 0
        self._errors = 0

    def set_human_fill_handler(self, handler: Optional[Callable[[Dict[str, Any]], None]]) -> None:
        self._human_fill_handler = handler

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._run_loop, name="bearbull-db-sink", daemon=True)
        self._thread.start()

    def stop(self, timeout: float = 5.0) -> None:
        if self._thread is None:
            return
        self._stop_event.set()
        self._flush_event.set()
        try:
            self._queue.put(None, timeout=0.2)
        except queue.Full:
            pass
        self._thread.join(timeout=timeout)
        self._thread = None

    def flush(self, timeout: float = 5.0) -> bool:
        """Signals immediate batch flush and waits until queued + in-flight writes finish."""
        self._flush_event.set()
        deadline = time.monotonic() + timeout
        with self._cond:
            while not (self._queue.empty() and self._in_flight == 0):
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return False
                self._cond.wait(timeout=min(0.05, remaining))
            return True

    def offer(self, event: SinkEvent) -> bool:
        """
        Non-blocking enqueue called from simulation / feed paths.
        Never drops `high` priority events (e.g. human fills) if avoidable;
        drops low-priority ticks when queue is full and increments `dropped`.
        """
        try:
            self._queue.put_nowait(event)
            return True
        except queue.Full:
            if event.priority == "high":
                # Evict one oldest low-priority item to make room, or wait briefly
                try:
                    evicted = self._queue.get_nowait()
                    if evicted is not None and evicted.priority == "high":
                        # Put back and wait briefly instead of dropping another high-priority event
                        self._queue.put(evicted, timeout=0.05)
                    else:
                        with self._lock:
                            self._dropped += 1
                    self._queue.put(event, timeout=0.05)
                    return True
                except Exception:
                    with self._lock:
                        self._errors += 1
                    return False
            with self._lock:
                self._dropped += 1
            return False

    def stats(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "active": self._thread is not None and self._thread.is_alive(),
                "queued": self._queue.qsize(),
                "written": self._written,
                "dropped": self._dropped,
                "errors": self._errors,
            }

    def _run_loop(self) -> None:
        batch_size = self.settings.sink_batch_size
        flush_sec = self.settings.sink_flush_ms / 1000.0
        batch: List[SinkEvent] = []
        last_flush = time.monotonic()

        while not self._stop_event.is_set() or not self._queue.empty():
            timeout = 0.01 if self._flush_event.is_set() else max(0.01, flush_sec - (time.monotonic() - last_flush))
            try:
                item = self._queue.get(timeout=timeout)
                if item is None:
                    break
                batch.append(item)
            except queue.Empty:
                pass

            if batch and (
                len(batch) >= batch_size
                or (time.monotonic() - last_flush) >= flush_sec
                or self._flush_event.is_set()
                or self._stop_event.is_set()
            ):
                with self._cond:
                    self._in_flight = len(batch)
                try:
                    self._flush_batch(batch)
                finally:
                    with self._cond:
                        self._in_flight = 0
                        if self._queue.empty():
                            self._flush_event.clear()
                        self._cond.notify_all()
                batch = []
                last_flush = time.monotonic()
            elif not batch and self._queue.empty() and self._flush_event.is_set():
                with self._cond:
                    self._flush_event.clear()
                    self._cond.notify_all()

        if batch:
            with self._cond:
                self._in_flight = len(batch)
            try:
                self._flush_batch(batch)
            finally:
                with self._cond:
                    self._in_flight = 0
                    self._cond.notify_all()

    def _flush_batch(self, batch: List[SinkEvent]) -> None:
        if not batch:
            return
        try:
            if not get_settings().db_enabled:
                return
            eng = self.db.engine or self.db.init_engine()
            if eng is None:
                with self._lock:
                    self._errors += len(batch)
                return

            price_ticks = [e.payload for e in batch if e.kind == "price_tick"]
            candles = [e.payload for e in batch if e.kind == "candle"]
            agent_snaps = [e.payload for e in batch if e.kind == "agent_snapshot"]
            market_events = [e.payload for e in batch if e.kind == "market_event"]
            human_fills = [e.payload for e in batch if e.kind == "human_fill"]

            raw = eng.raw_connection()
            try:
                cur = raw.cursor()
                try:
                    cur.execute("SET time_zone = '+00:00'")
                    for pt in price_ticks:
                        cur.execute(
                            "CALL sp_record_price_tick(%s, %s, %s, %s, %s, %s)",
                            (
                                pt["stock_id"],
                                pt.get("run_id"),
                                pt["price"],
                                pt.get("qty", 0.0),
                                pt.get("executed_at") or datetime.now(timezone.utc).replace(tzinfo=None),
                                pt.get("sim_ts_ns"),
                            ),
                        )
                    if candles:
                        cur.executemany(
                            """
                            INSERT INTO stock_price_history (
                                stock_id, run_id, interval_type, bucket_start, sim_ts_ns,
                                open, high, low, close, volume, trade_count
                            )
                            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                            ON DUPLICATE KEY UPDATE
                                high = GREATEST(high, VALUES(high)),
                                low = LEAST(low, VALUES(low)),
                                close = VALUES(close),
                                volume = volume + VALUES(volume),
                                trade_count = trade_count + VALUES(trade_count),
                                sim_ts_ns = COALESCE(VALUES(sim_ts_ns), sim_ts_ns)
                            """,
                            [
                                (
                                    c["stock_id"],
                                    c.get("run_id"),
                                    c["interval_type"],
                                    c["bucket_start"],
                                    c.get("sim_ts_ns"),
                                    c["open"],
                                    c["high"],
                                    c["low"],
                                    c["close"],
                                    c.get("volume", 0.0),
                                    c.get("trade_count", 1),
                                )
                                for c in candles
                            ],
                        )
                    if agent_snaps:
                        cur.executemany(
                            """
                            INSERT INTO agent_pnl_snapshots (
                                run_id, agent_id, sim_ts_ns, cash, inventory, equity, realized_pnl, unrealized_pnl
                            )
                            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                            """,
                            [
                                (
                                    s["run_id"],
                                    s["agent_id"],
                                    s["sim_ts_ns"],
                                    s["cash"],
                                    s["inventory"],
                                    s["equity"],
                                    s.get("realized_pnl", 0.0),
                                    s.get("unrealized_pnl", 0.0),
                                )
                                for s in agent_snaps
                            ],
                        )
                    if market_events:
                        cur.executemany(
                            """
                            INSERT INTO market_events (
                                run_id, stock_id, event_type, magnitude, details, sim_ts_ns
                            )
                            VALUES (%s, %s, %s, %s, %s, %s)
                            """,
                            [
                                (
                                    m.get("run_id"),
                                    m.get("stock_id"),
                                    m["event_type"],
                                    m.get("magnitude", 1.0),
                                    m.get("details"),
                                    m.get("sim_ts_ns"),
                                )
                                for m in market_events
                            ],
                        )
                    raw.commit()
                finally:
                    cur.close()
            finally:
                raw.close()

            # Process human fills via dedicated handler so settlement & WS push execute cleanly
            for hf in human_fills:
                if self._human_fill_handler is not None:
                    self._human_fill_handler(hf)

            with self._lock:
                self._written += len(batch)
        except Exception as exc:
            logger.warning("PersistenceSink batch error (%d items): %s", len(batch), exc)
            with self._lock:
                self._errors += len(batch)
