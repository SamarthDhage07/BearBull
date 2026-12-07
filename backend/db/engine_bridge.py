"""Simulation & Agent DB bridge (Path A HumanProxy order routing + non-blocking observer)."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
import threading
from typing import Any, Dict, List, Optional

from sqlalchemy import text

from db.config import get_settings
from db.pool import DatabaseManager, db_manager
from db.repo import auth_wallet as wallet_repo
from db.repo import trading as trading_repo
from db.routers.ws_user import user_ws_manager
from db.sink import PersistenceSink, SinkEvent
from matching_engine import OrderType, Side

logger = logging.getLogger("bearbull.db.engine_bridge")

_SHOCK_EVENT_MAP = {
    "flash_crash": "FLASH_CRASH",
    "liquidity_crisis": "LIQUIDITY_CRISIS",
    "volatility_spike": "VOL_SPIKE",
    "negative_news": "NEWS_JUMP",
    "positive_news": "NEWS_JUMP",
}


class SimulationPersistenceObserver:
    """
    Attached to a Simulation instance via `sim.add_observer(...)`.
    Never modifies Simulation PRNG or state; only queues events to `PersistenceSink`.
    """

    def __init__(
        self,
        db: DatabaseManager,
        sink: PersistenceSink,
        db_run_id: int,
        external_run_id: str,
        stock_id: Optional[int],
        agent_db_ids: Dict[str, int],
        bridge: "EngineBridge",
        snapshot_every_n: int = 25,
    ):
        self.db = db
        self.sink = sink
        self.db_run_id = db_run_id
        self.external_run_id = external_run_id
        self.stock_id = stock_id
        self.agent_db_ids = agent_db_ids
        self.bridge = bridge
        self.snapshot_every_n = max(1, snapshot_every_n)

    def on_shock(self, sim: Any, shock_type: str, magnitude: float, _duration_ticks: int) -> None:
        ev_type = _SHOCK_EVENT_MAP.get(shock_type, "NEWS_JUMP")
        sim_ts_ns = sim.tick * 1_000_000
        self.sink.offer(
            SinkEvent(
                kind="market_event",
                payload={
                    "run_id": self.db_run_id,
                    "stock_id": self.stock_id,
                    "event_type": ev_type,
                    "magnitude": float(magnitude),
                    "details": f"{shock_type} at tick {sim.tick}",
                    "sim_ts_ns": sim_ts_ns,
                },
                priority="normal",
            )
        )

    def on_step(self, sim: Any, record: Dict[str, Any], tick_trades: List[Any]) -> None:
        tick_idx = int(record["tick"])
        sim_ts_ns = tick_idx * 1_000_000
        now = datetime.now(timezone.utc).replace(tzinfo=None)

        # 1. Human fills resting in the engine book
        for t in tick_trades:
            buy_db_oid = self.bridge.lookup_db_order(self.db_run_id, t.buy_order_id)
            sell_db_oid = self.bridge.lookup_db_order(self.db_run_id, t.sell_order_id)
            if buy_db_oid is not None or sell_db_oid is not None:
                self.sink.offer(
                    SinkEvent(
                        kind="human_fill",
                        payload={
                            "buy_order_id": buy_db_oid,
                            "sell_order_id": sell_db_oid,
                            "price": float(t.price),
                            "quantity": float(t.quantity),
                            "run_id": self.db_run_id,
                            "sim_ts_ns": sim_ts_ns,
                        },
                        priority="high",
                    )
                )

        # 2. Aggregated price tick / candle into stock_price_history
        mid = record.get("mid")
        if self.stock_id is not None and mid is not None and float(mid) > 0:
            tick_vol = sum(float(t.quantity) for t in tick_trades)
            self.sink.offer(
                SinkEvent(
                    kind="price_tick",
                    payload={
                        "stock_id": self.stock_id,
                        "run_id": self.db_run_id,
                        "price": float(mid),
                        "qty": tick_vol,
                        "executed_at": now,
                        "sim_ts_ns": sim_ts_ns,
                    },
                    priority="normal",
                )
            )

        # 3. Periodic or final-tick agent PnL snapshots
        is_final = sim.tick >= sim.genome.ticks
        if (tick_idx % self.snapshot_every_n == 0) or is_final:
            mark = float(mid) if mid is not None else float(sim.genome.initial_price)
            for ag in sim.agents:
                ag_db_id = self.agent_db_ids.get(ag.agent_id)
                if ag_db_id is None:
                    continue
                equity = float(ag.cash) + float(ag.inventory) * mark
                self.sink.offer(
                    SinkEvent(
                        kind="agent_snapshot",
                        payload={
                            "run_id": self.db_run_id,
                            "agent_id": ag_db_id,
                            "sim_ts_ns": sim_ts_ns,
                            "cash": float(ag.cash),
                            "inventory": float(ag.inventory),
                            "equity": round(equity, 4),
                            "realized_pnl": float(ag.realized_pnl),
                            "unrealized_pnl": float(ag.unrealized_pnl),
                        },
                        priority="normal",
                    )
                )


class EngineBridge:
    """Coordinates active Simulation runs, HumanProxy order submission, and DB settlement."""

    def __init__(self):
        self._lock = threading.Lock()
        # symbol -> {external_run_id, db_run_id, sim, observer}
        self._active_by_symbol: Dict[str, Dict[str, Any]] = {}
        self._runs_by_ext_id: Dict[str, Dict[str, Any]] = {}
        self._engine_to_db_order: Dict[tuple[int, int], int] = {}

    def clear(self) -> None:
        with self._lock:
            self._active_by_symbol.clear()
            self._runs_by_ext_id.clear()
            self._engine_to_db_order.clear()

    def lookup_db_order(self, db_run_id: int, engine_order_id: int) -> Optional[int]:
        with self._lock:
            return self._engine_to_db_order.get((db_run_id, engine_order_id))

    def get_active_for_symbol(self, symbol: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            return self._active_by_symbol.get(symbol.upper())

    def register_run(
        self,
        external_run_id: str,
        sim: Any,
        db: Optional[DatabaseManager] = None,
        experiment_code: Optional[str] = None,
    ) -> Optional[int]:
        if not get_settings().db_enabled:
            return None
        dbm = db or db_manager
        sink: Optional[PersistenceSink] = getattr(dbm, "sink", None)
        if sink is None:
            return None

        try:
            symbol = sim.genome.symbol.upper()
            config_str = sim.genome.to_json()
            with dbm.transaction() as conn:
                stock_id = conn.execute(
                    text("SELECT stock_id FROM stocks WHERE ticker = :t LIMIT 1"),
                    {"t": symbol},
                ).scalar()

                conn.execute(
                    text(
                        """
                        INSERT INTO simulation_runs (
                            external_run_id, experiment_code, genome_hash, seed, config_json, status
                        )
                        VALUES (:ext, :code, :gh, :seed, CAST(:cfg AS JSON), 'RUNNING')
                        """
                    ),
                    {
                        "ext": external_run_id,
                        "code": experiment_code,
                        "gh": sim.genome.genome_hash(),
                        "seed": int(sim.genome.seed),
                        "cfg": config_str,
                    },
                )
                db_run_id = int(conn.execute(text("SELECT LAST_INSERT_ID()")).scalar())

                type_rows = conn.execute(text("SELECT agent_type_id, name FROM agent_types")).fetchall()
                type_map = {r[1]: int(r[0]) for r in type_rows}

                agent_db_ids: Dict[str, int] = {}
                for ag in sim.agents:
                    uname = f"ag_{db_run_id}_{ag.agent_id}"[:64]
                    email = f"{uname}@agent.bearbull.local"
                    conn.execute(
                        text(
                            "INSERT INTO users (username, email, password_hash, role, is_active) "
                            "VALUES (:u, :e, 'AGENT_NO_LOGIN', 'AGENT', 1)"
                        ),
                        {"u": uname, "e": email},
                    )
                    ag_uid = int(conn.execute(text("SELECT LAST_INSERT_ID()")).scalar())
                    at_id = type_map.get(ag.archetype)
                    if at_id is None:
                        continue
                    conn.execute(
                        text(
                            "INSERT INTO agents (user_id, agent_type_id, display_name, run_id) "
                            "VALUES (:uid, :atid, :dn, :rid)"
                        ),
                        {"uid": ag_uid, "atid": at_id, "dn": ag.agent_id, "rid": db_run_id},
                    )
                    agent_db_ids[ag.agent_id] = int(conn.execute(text("SELECT LAST_INSERT_ID()")).scalar())

            obs = SimulationPersistenceObserver(
                db=dbm,
                sink=sink,
                db_run_id=db_run_id,
                external_run_id=external_run_id,
                stock_id=int(stock_id) if stock_id is not None else None,
                agent_db_ids=agent_db_ids,
                bridge=self,
            )
            sim.add_observer(obs)

            entry = {
                "external_run_id": external_run_id,
                "db_run_id": db_run_id,
                "sim": sim,
                "observer": obs,
                "symbol": symbol,
            }
            with self._lock:
                self._active_by_symbol[symbol] = entry
                self._runs_by_ext_id[external_run_id] = entry
            return db_run_id
        except Exception as exc:
            logger.warning("Failed to register simulation run in DB (continuing in-memory): %s", exc)
            return None

    def finalize_run(self, external_run_id: str, sim: Any, db: Optional[DatabaseManager] = None) -> None:
        if not get_settings().db_enabled:
            return
        dbm = db or db_manager
        with self._lock:
            entry = self._runs_by_ext_id.pop(external_run_id, None)
            if entry and self._active_by_symbol.get(entry["symbol"], {}).get("external_run_id") == external_run_id:
                self._active_by_symbol.pop(entry["symbol"], None)

        if not entry:
            return

        db_run_id = entry["db_run_id"]
        sink: Optional[PersistenceSink] = getattr(dbm, "sink", None)
        if sink is not None:
            sink.flush(timeout=5.0)

        try:
            with dbm.transaction() as conn:
                conn.execute(
                    text(
                        "UPDATE simulation_runs "
                        "SET status = 'COMPLETED', ended_at = CURRENT_TIMESTAMP(6), ticks_processed = :ticks "
                        "WHERE run_id = :rid"
                    ),
                    {"ticks": int(sim.tick), "rid": db_run_id},
                )

            with dbm.connection() as conn:
                raw = conn.connection
                cur = raw.cursor()
                try:
                    cur.execute("CALL sp_refresh_agent_leaderboard(%s)", (db_run_id,))
                    while cur.nextset():
                        pass
                    raw.commit()
                finally:
                    cur.close()
        except Exception as exc:
            logger.warning("Failed to finalize simulation run %s in DB: %s", external_run_id, exc)

    def submit_human_order_to_engine(self, db: DatabaseManager, order: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """Path A HumanProxy hook called by trading_repo.place_order for ENGINE stocks."""
        symbol = str(order["ticker"]).upper()
        entry = self.get_active_for_symbol(symbol)
        if not entry:
            return None

        sim = entry["sim"]
        db_run_id = entry["db_run_id"]
        side = Side.BUY if order["side"] == "BUY" else Side.SELL
        otype = OrderType.MARKET if order["order_type"] == "MARKET" else OrderType.LIMIT
        qty = float(order["quantity"])
        lim_p = float(order["limit_price"]) if order["limit_price"] is not None else None

        # Pre-trade risk validation through the engine's existing RiskEngine
        proxy_id = f"human_{order['user_id']}"
        wallet = wallet_repo.get_wallet_summary(db, int(order["user_id"]))
        risk_res = sim.risk_engine.validate_order(
            agent_id=proxy_id,
            side=side,
            order_type=otype,
            qty=qty,
            price=lim_p or float(order["current_price"]),
            current_inventory=0.0,
            current_cash=float(wallet["balance"]),
        )
        if not risk_res.passed:
            trading_repo.reject_order(db, int(order["order_id"]), risk_res.reason or risk_res.rejection_code or "Risk rejected")
            self._push_user_updates(db, int(order["user_id"]), int(order["order_id"]))
            return {"handled": True, "rejected": True}

        placed_order, trades = sim.engine.submit_order(
            symbol=symbol,
            agent_id=proxy_id,
            side=side,
            order_type=otype,
            quantity=qty,
            price=lim_p,
        )

        with db.transaction() as conn:
            conn.execute(
                text("UPDATE orders SET run_id = :rid, engine_order_id = :eoid WHERE order_id = :oid"),
                {"rid": db_run_id, "eoid": placed_order.order_id, "oid": int(order["order_id"])},
            )

        with self._lock:
            self._engine_to_db_order[(db_run_id, placed_order.order_id)] = int(order["order_id"])

        sim_ts_ns = sim.tick * 1_000_000
        for t in trades:
            buy_db_oid = self.lookup_db_order(db_run_id, t.buy_order_id)
            sell_db_oid = self.lookup_db_order(db_run_id, t.sell_order_id)
            if buy_db_oid is not None or sell_db_oid is not None:
                trading_repo.execute_trade(
                    db,
                    buy_order_id=buy_db_oid,
                    sell_order_id=sell_db_oid,
                    price=float(t.price),
                    quantity=float(t.quantity),
                    run_id=db_run_id,
                    sim_ts_ns=sim_ts_ns,
                )

        # IOC or MARKET order with unfilled remainder in engine: cancel remaining and release reservation
        if order["order_type"] == "MARKET" or (order["time_in_force"] == "IOC" and placed_order.remaining > 1e-9):
            if placed_order.remaining > 1e-9:
                sim.engine.cancel_order(symbol, placed_order.order_id)
                updated = trading_repo.get_order_by_id(db, int(order["order_id"]))
                if updated and updated["status"] in ("PENDING", "PARTIAL"):
                    if float(updated["filled_quantity"]) == 0:
                        trading_repo.reject_order(db, int(order["order_id"]), "No liquidity available in engine book")
                    else:
                        # Release remaining reservation on partial IOC/MARKET fill
                        with db.connection() as conn:
                            raw = conn.connection
                            cur = raw.cursor()
                            try:
                                cur.execute("CALL sp_cancel_order(%s, %s)", (int(order["user_id"]), int(order["order_id"])))
                                raw.commit()
                            finally:
                                cur.close()

        self._push_user_updates(db, int(order["user_id"]), int(order["order_id"]))
        return {"handled": True, "engine_order_id": placed_order.order_id}

    def cancel_human_order_in_engine(self, _db: DatabaseManager, order: Dict[str, Any]) -> None:
        if order.get("engine_order_id") is None or order.get("run_id") is None:
            return
        with self._lock:
            entry = self._active_by_symbol.get(str(order["ticker"]).upper())
        if entry and entry["db_run_id"] == order["run_id"]:
            entry["sim"].engine.cancel_order(entry["symbol"], int(order["engine_order_id"]))

    def handle_sink_human_fill(self, payload: Dict[str, Any]) -> None:
        """Called by PersistenceSink worker thread when a resting human order fills during sim.step()."""
        buy_oid = payload.get("buy_order_id")
        sell_oid = payload.get("sell_order_id")
        trading_repo.execute_trade(
            db_manager,
            buy_order_id=buy_oid,
            sell_order_id=sell_oid,
            price=float(payload["price"]),
            quantity=float(payload["quantity"]),
            run_id=payload.get("run_id"),
            sim_ts_ns=payload.get("sim_ts_ns"),
        )
        for oid in (buy_oid, sell_oid):
            if oid is not None:
                ord_row = trading_repo.get_order_by_id(db_manager, int(oid))
                if ord_row:
                    self._push_user_updates(db_manager, int(ord_row["user_id"]), int(oid))

    def _push_user_updates(self, db: DatabaseManager, user_id: int, order_id: int) -> None:
        try:
            order = trading_repo.get_order_by_id(db, order_id)
            wallet = wallet_repo.get_wallet_summary(db, user_id)
            portfolio = trading_repo.get_portfolio_summary(db, user_id)
            if order:
                user_ws_manager.send_user_event(user_id, "order_update", _serialize_dict(order))
            user_ws_manager.send_user_event(user_id, "wallet_update", _serialize_dict(wallet))
            user_ws_manager.send_user_event(user_id, "portfolio_update", _serialize_dict(portfolio))
        except Exception:
            pass


def _serialize_dict(d: Dict[str, Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for k, v in d.items():
        if hasattr(v, "isoformat"):
            out[k] = v.isoformat()
        elif type(v).__name__ == "Decimal":
            out[k] = float(v)
        else:
            out[k] = v
    return out


engine_bridge = EngineBridge()
