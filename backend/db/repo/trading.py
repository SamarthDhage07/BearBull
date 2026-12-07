"""Repository methods for order lifecycle, trade settlement, Path B fills, and portfolio queries."""

from __future__ import annotations

from datetime import datetime
import logging
from typing import Any, Callable, Dict, List, Optional

from fastapi import HTTPException
from sqlalchemy import text

from db.pool import DB_ERRORS, DatabaseManager, extract_mysql_error, run_with_deadlock_retry

logger = logging.getLogger("bearbull.db.trading")

# Optional Phase 5 hook: EngineRouter submits/cancels Path A orders when a live Simulation is running
_ENGINE_ORDER_HOOK: Optional[Callable[[DatabaseManager, Dict[str, Any]], Optional[Dict[str, Any]]]] = None
_ENGINE_CANCEL_HOOK: Optional[Callable[[DatabaseManager, Dict[str, Any]], None]] = None


def register_engine_hooks(
    submit_hook: Optional[Callable[[DatabaseManager, Dict[str, Any]], Optional[Dict[str, Any]]]] = None,
    cancel_hook: Optional[Callable[[DatabaseManager, Dict[str, Any]], None]] = None,
) -> None:
    global _ENGINE_ORDER_HOOK, _ENGINE_CANCEL_HOOK
    _ENGINE_ORDER_HOOK = submit_hook
    _ENGINE_CANCEL_HOOK = cancel_hook


def get_order_by_id(db: DatabaseManager, order_id: int) -> Optional[Dict[str, Any]]:
    with db.connection() as conn:
        row = conn.execute(
            text(
                "SELECT o.*, s.ticker, s.price_source, s.current_price "
                "FROM orders o INNER JOIN stocks s ON s.stock_id = o.stock_id "
                "WHERE o.order_id = :oid LIMIT 1"
            ),
            {"oid": order_id},
        ).mappings().first()
        return dict(row) if row else None


def execute_trade(
    db: DatabaseManager,
    buy_order_id: Optional[int],
    sell_order_id: Optional[int],
    price: float,
    quantity: float,
    run_id: Optional[int] = None,
    sim_ts_ns: Optional[int] = None,
) -> None:
    def _op() -> None:
        with db.connection() as conn:
            raw = conn.connection
            cur = raw.cursor()
            try:
                cur.execute(
                    "CALL sp_execute_trade(%s, %s, %s, %s, %s, %s)",
                    (buy_order_id, sell_order_id, price, quantity, run_id, sim_ts_ns),
                )
                raw.commit()
            except Exception:
                raw.rollback()
                raise
            finally:
                cur.close()

    try:
        run_with_deadlock_retry(_op)
    except DB_ERRORS as exc:
        errno, msg = extract_mysql_error(exc)
        if errno == 1644:
            raise HTTPException(status_code=400, detail=msg) from exc
        raise HTTPException(status_code=500, detail=msg) from exc


def execute_market_fill(db: DatabaseManager, order_id: int) -> None:
    def _op() -> None:
        with db.connection() as conn:
            raw = conn.connection
            cur = raw.cursor()
            try:
                cur.execute("CALL sp_execute_market_fill(%s)", (order_id,))
                raw.commit()
            except Exception:
                raw.rollback()
                raise
            finally:
                cur.close()

    try:
        run_with_deadlock_retry(_op)
    except DB_ERRORS as exc:
        errno, msg = extract_mysql_error(exc)
        if errno == 1644:
            raise HTTPException(status_code=400, detail=msg) from exc
        raise HTTPException(status_code=500, detail=msg) from exc


def reject_order(db: DatabaseManager, order_id: int, reason: str) -> None:
    def _op() -> None:
        with db.connection() as conn:
            raw = conn.connection
            cur = raw.cursor()
            try:
                cur.execute("CALL sp_reject_order(%s, %s)", (order_id, reason[:255]))
                raw.commit()
            except Exception:
                raw.rollback()
                raise
            finally:
                cur.close()

    try:
        run_with_deadlock_retry(_op)
    except DB_ERRORS as exc:
        errno, msg = extract_mysql_error(exc)
        if errno == 1644:
            raise HTTPException(status_code=400, detail=msg) from exc
        raise HTTPException(status_code=500, detail=msg) from exc


def place_order(
    db: DatabaseManager,
    user_id: int,
    stock_id: int,
    side: str,
    order_type: str,
    time_in_force: str,
    quantity: float,
    limit_price: Optional[float] = None,
) -> Dict[str, Any]:
    def _place_in_db() -> int:
        with db.connection() as conn:
            raw = conn.connection
            cur = raw.cursor()
            try:
                cur.execute(
                    "CALL sp_place_order(%s, %s, %s, %s, %s, %s, %s, @oid, @ostatus, @omsg)",
                    (user_id, stock_id, side, order_type, time_in_force, quantity, limit_price),
                )
                cur.execute("SELECT @oid, @ostatus, @omsg")
                oid, _status, _msg = cur.fetchone()
                raw.commit()
                return int(oid)
            except Exception:
                raw.rollback()
                raise
            finally:
                cur.close()

    try:
        order_id = run_with_deadlock_retry(_place_in_db)
    except DB_ERRORS as exc:
        errno, msg = extract_mysql_error(exc)
        if errno == 1644:
            raise HTTPException(status_code=400, detail=msg) from exc
        raise HTTPException(status_code=500, detail=msg) from exc

    order = get_order_by_id(db, order_id)
    assert order is not None

    # Path A (ENGINE) if a live simulation is running for this symbol
    handled_by_engine = False
    if order["price_source"] == "ENGINE" and _ENGINE_ORDER_HOOK is not None:
        hook_res = _ENGINE_ORDER_HOOK(db, order)
        if hook_res is not None:
            handled_by_engine = True

    # Path B (FEED) or Path A fallback when no live simulation is running
    if not handled_by_engine:
        curr_p = float(order["current_price"])
        if order["order_type"] == "MARKET":
            execute_market_fill(db, order_id)
        elif order["order_type"] == "LIMIT" and order["limit_price"] is not None:
            lim_p = float(order["limit_price"])
            if (order["side"] == "BUY" and lim_p >= curr_p) or (order["side"] == "SELL" and lim_p <= curr_p):
                # Fill immediately at current market price (respecting limit constraint)
                if order["side"] == "BUY":
                    execute_trade(db, order_id, None, curr_p, float(order["quantity"]))
                else:
                    execute_trade(db, None, order_id, curr_p, float(order["quantity"]))
            elif order["time_in_force"] == "IOC":
                # Unfilled IOC cancels immediately
                cancel_order(db, user_id, order_id)

    return get_order_by_id(db, order_id) or order


def cancel_order(db: DatabaseManager, user_id: int, order_id: int) -> Dict[str, Any]:
    existing = get_order_by_id(db, order_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Order not found")
    if existing["user_id"] != user_id:
        raise HTTPException(status_code=403, detail="Not authorized to cancel this order")

    if _ENGINE_CANCEL_HOOK is not None and existing.get("engine_order_id") is not None:
        try:
            _ENGINE_CANCEL_HOOK(db, existing)
        except Exception as exc:
            logger.warning("Engine cancel hook error for order %s: %s", order_id, exc)

    def _op() -> None:
        with db.connection() as conn:
            raw = conn.connection
            cur = raw.cursor()
            try:
                cur.execute("CALL sp_cancel_order(%s, %s)", (user_id, order_id))
                raw.commit()
            except Exception:
                raw.rollback()
                raise
            finally:
                cur.close()

    try:
        run_with_deadlock_retry(_op)
    except DB_ERRORS as exc:
        errno, msg = extract_mysql_error(exc)
        if errno == 1644:
            raise HTTPException(status_code=400, detail=msg) from exc
        raise HTTPException(status_code=500, detail=msg) from exc

    return get_order_by_id(db, order_id) or existing


def check_feed_limit_orders(db: DatabaseManager, stock_id: int, new_price: float) -> int:
    """Checks open LIMIT orders on a FEED stock against a new price tick and fills marketable ones."""
    filled_count = 0
    with db.connection() as conn:
        open_orders = [
            dict(r)
            for r in conn.execute(
                text(
                    """
                    SELECT order_id, side, quantity, filled_quantity, limit_price
                    FROM orders
                    WHERE stock_id = :sid
                      AND order_type = 'LIMIT'
                      AND status IN ('PENDING', 'PARTIAL')
                      AND (
                          (side = 'BUY' AND limit_price >= :p)
                          OR (side = 'SELL' AND limit_price <= :p)
                      )
                    ORDER BY created_at ASC, order_id ASC
                    """
                ),
                {"sid": stock_id, "p": new_price},
            ).mappings().all()
        ]

    for o in open_orders:
        rem = float(o["quantity"]) - float(o["filled_quantity"])
        if rem <= 0:
            continue
        try:
            if o["side"] == "BUY":
                execute_trade(db, o["order_id"], None, new_price, rem)
            else:
                execute_trade(db, None, o["order_id"], new_price, rem)
            filled_count += 1
        except Exception as exc:
            logger.debug("Limit check skip for order %s: %s", o["order_id"], exc)
    return filled_count


def list_user_orders(
    db: DatabaseManager,
    user_id: int,
    status: Optional[str] = None,
    stock_id: Optional[int] = None,
    limit: int = 50,
    offset: int = 0,
) -> Dict[str, Any]:
    clauses = ["o.user_id = :uid"]
    params: Dict[str, Any] = {"uid": user_id, "lim": limit, "off": offset}
    if status:
        clauses.append("o.status = :status")
        params["status"] = status.upper()
    if stock_id is not None:
        clauses.append("o.stock_id = :sid")
        params["sid"] = stock_id

    where_sql = " AND ".join(clauses)
    with db.connection() as conn:
        total = conn.execute(text(f"SELECT COUNT(*) FROM orders o WHERE {where_sql}"), params).scalar() or 0
        rows = [
            dict(r)
            for r in conn.execute(
                text(
                    f"SELECT o.*, s.ticker, s.price_source "
                    f"FROM orders o INNER JOIN stocks s ON s.stock_id = o.stock_id "
                    f"WHERE {where_sql} ORDER BY o.created_at DESC, o.order_id DESC "
                    f"LIMIT :lim OFFSET :off"
                ),
                params,
            ).mappings().all()
        ]
    return {"items": rows, "total": int(total), "limit": limit, "offset": offset}


def list_user_transactions(
    db: DatabaseManager,
    user_id: int,
    stock_id: Optional[int] = None,
    side: Optional[str] = None,
    from_ts: Optional[datetime] = None,
    to_ts: Optional[datetime] = None,
    limit: int = 50,
    offset: int = 0,
) -> Dict[str, Any]:
    clauses = ["user_id = :uid"]
    params: Dict[str, Any] = {"uid": user_id, "lim": limit, "off": offset}
    if stock_id is not None:
        clauses.append("stock_id = :sid")
        params["sid"] = stock_id
    if side:
        clauses.append("side = :side")
        params["side"] = side.upper()
    if from_ts is not None:
        clauses.append("executed_at >= :from_ts")
        params["from_ts"] = from_ts
    if to_ts is not None:
        clauses.append("executed_at <= :to_ts")
        params["to_ts"] = to_ts

    where_sql = " AND ".join(clauses)
    with db.connection() as conn:
        total = conn.execute(
            text(f"SELECT COUNT(*) FROM v_transaction_history WHERE {where_sql}"),
            params,
        ).scalar() or 0
        rows = [
            dict(r)
            for r in conn.execute(
                text(
                    f"SELECT * FROM v_transaction_history WHERE {where_sql} "
                    f"ORDER BY executed_at DESC, trade_id DESC LIMIT :lim OFFSET :off"
                ),
                params,
            ).mappings().all()
        ]
    return {"items": rows, "total": int(total), "limit": limit, "offset": offset}


def list_recent_trades(
    db: DatabaseManager,
    stock_id: Optional[int] = None,
    limit: int = 50,
) -> List[Dict[str, Any]]:
    where_sql = "WHERE t.stock_id = :sid" if stock_id is not None else ""
    params: Dict[str, Any] = {"lim": limit}
    if stock_id is not None:
        params["sid"] = stock_id
    with db.connection() as conn:
        return [
            dict(r)
            for r in conn.execute(
                text(
                    f"SELECT t.trade_id, t.stock_id, s.ticker, t.run_id, t.price, t.quantity, "
                    f"t.executed_at, t.sim_ts_ns, t.buy_order_id, t.sell_order_id "
                    f"FROM trades t INNER JOIN stocks s ON s.stock_id = t.stock_id "
                    f"{where_sql} ORDER BY t.executed_at DESC, t.trade_id DESC LIMIT :lim"
                ),
                params,
            ).mappings().all()
        ]


def get_portfolio_summary(db: DatabaseManager, user_id: int) -> Dict[str, Any]:
    with db.connection() as conn:
        row = conn.execute(
            text("SELECT * FROM v_user_portfolio_summary WHERE user_id = :uid LIMIT 1"),
            {"uid": user_id},
        ).mappings().first()
        if not row:
            raise HTTPException(status_code=404, detail="Portfolio not found")
        return dict(row)


def get_portfolio_holdings(db: DatabaseManager, user_id: int) -> List[Dict[str, Any]]:
    with db.connection() as conn:
        return [
            dict(r)
            for r in conn.execute(
                text("SELECT * FROM v_portfolio_holdings WHERE user_id = :uid ORDER BY market_value DESC"),
                {"uid": user_id},
            ).mappings().all()
        ]


def get_portfolio_history(db: DatabaseManager, user_id: int, limit: int = 90) -> List[Dict[str, Any]]:
    with db.connection() as conn:
        rows = [
            dict(r)
            for r in conn.execute(
                text(
                    "SELECT ps.snapshot_id, ps.snapshot_date, ps.cash_value, ps.holdings_value, ps.total_value "
                    "FROM portfolio_snapshots ps "
                    "INNER JOIN portfolios p ON p.portfolio_id = ps.portfolio_id "
                    "WHERE p.user_id = :uid ORDER BY ps.snapshot_date DESC LIMIT :lim"
                ),
                {"uid": user_id, "lim": limit},
            ).mappings().all()
        ]
    rows.reverse()
    return rows


def get_portfolio_allocation(db: DatabaseManager, user_id: int) -> Dict[str, Any]:
    summary = get_portfolio_summary(db, user_id)
    holdings = get_portfolio_holdings(db, user_id)
    total_eq = float(summary["total_equity"]) or 1.0
    by_stock = [
        {
            "ticker": h["ticker"],
            "company_name": h["company_name"],
            "sector_name": h["sector_name"],
            "market_value": float(h["market_value"]),
            "weight_pct": round(float(h["market_value"]) / total_eq * 100.0, 2),
        }
        for h in holdings
        if float(h["quantity"]) > 0
    ]
    by_sector_map: Dict[str, float] = {}
    for h in holdings:
        if float(h["quantity"]) > 0:
            sec = h["sector_name"]
            by_sector_map[sec] = by_sector_map.get(sec, 0.0) + float(h["market_value"])
    by_sector = [
        {
            "sector_name": sec,
            "market_value": round(val, 4),
            "weight_pct": round(val / total_eq * 100.0, 2),
        }
        for sec, val in sorted(by_sector_map.items(), key=lambda x: x[1], reverse=True)
    ]
    return {
        "total_equity": float(summary["total_equity"]),
        "cash_value": float(summary["wallet_balance"]),
        "cash_weight_pct": round(float(summary["wallet_balance"]) / total_eq * 100.0, 2),
        "by_stock": by_stock,
        "by_sector": by_sector,
    }
