"""Repository methods for analytics views/procedures and admin operations (CRUD, dividends, EOD)."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any, Dict, List, Optional

from fastapi import HTTPException
from sqlalchemy import text

from db.pool import DB_ERRORS, INTEGRITY_ERRORS, DatabaseManager, extract_mysql_error, run_with_deadlock_retry


def get_user_leaderboard(db: DatabaseManager, limit: int = 50, offset: int = 0) -> Dict[str, Any]:
    with db.connection() as conn:
        total = conn.execute(text("SELECT COUNT(*) FROM v_leaderboard_users")).scalar() or 0
        items = [
            dict(r)
            for r in conn.execute(
                text("SELECT * FROM v_leaderboard_users ORDER BY rank_pos ASC LIMIT :lim OFFSET :off"),
                {"lim": limit, "off": offset},
            ).mappings().all()
        ]
    return {"items": items, "total": int(total), "limit": limit, "offset": offset}


def get_agent_leaderboard(
    db: DatabaseManager,
    run_id: Optional[int] = None,
    limit: int = 50,
    offset: int = 0,
) -> Dict[str, Any]:
    with db.connection() as conn:
        if run_id is None:
            run_id = conn.execute(
                text("SELECT run_id FROM simulation_runs ORDER BY started_at DESC, run_id DESC LIMIT 1")
            ).scalar()
        if run_id is None:
            return {"run_id": None, "items": [], "total": 0, "limit": limit, "offset": offset}

        total = conn.execute(
            text("SELECT COUNT(*) FROM v_leaderboard_agents WHERE run_id = :rid"),
            {"rid": run_id},
        ).scalar() or 0
        items = [
            dict(r)
            for r in conn.execute(
                text(
                    "SELECT * FROM v_leaderboard_agents WHERE run_id = :rid "
                    "ORDER BY rank_pos ASC LIMIT :lim OFFSET :off"
                ),
                {"rid": run_id, "lim": limit, "off": offset},
            ).mappings().all()
        ]
    return {"run_id": int(run_id), "items": items, "total": int(total), "limit": limit, "offset": offset}


def get_stock_analytics(
    db: DatabaseManager,
    stock_id: int,
    interval: str = "1D",
    from_ts: Optional[datetime] = None,
    to_ts: Optional[datetime] = None,
) -> Dict[str, Any]:
    iv = interval.upper()
    if iv not in {"TICK", "1M", "5M", "1D"}:
        raise HTTPException(status_code=400, detail="Invalid interval")

    with db.connection() as conn:
        stock = conn.execute(
            text("SELECT * FROM v_market_overview WHERE stock_id = :sid LIMIT 1"),
            {"sid": stock_id},
        ).mappings().first()
        if not stock:
            raise HTTPException(status_code=404, detail="Stock not found")

        sma_5 = conn.execute(text("SELECT fn_sma(:sid, 5, :iv)"), {"sid": stock_id, "iv": iv}).scalar()
        sma_20 = conn.execute(text("SELECT fn_sma(:sid, 20, :iv)"), {"sid": stock_id, "iv": iv}).scalar()

        raw = conn.connection
        cur = raw.cursor()
        try:
            cur.execute("CALL sp_stock_analytics(%s, %s, %s, %s)", (stock_id, from_ts, to_ts, iv))
            cols = [d[0] for d in cur.description] if cur.description else []
            rows = [dict(zip(cols, r)) for r in cur.fetchall()]
            while cur.nextset():
                pass
        finally:
            cur.close()

    return {
        "stock": dict(stock),
        "interval": iv,
        "sma_5": float(sma_5 or 0.0),
        "sma_20": float(sma_20 or 0.0),
        "series": rows[-180:],
    }


def get_volume_breakdown(db: DatabaseManager) -> Dict[str, Any]:
    with db.connection() as conn:
        by_stock = [
            dict(r)
            for r in conn.execute(
                text(
                    "SELECT stock_id, ticker, company_name, sector_name, day_volume, current_price, "
                    "ROUND(day_volume * current_price, 4) AS turnover "
                    "FROM v_market_overview WHERE is_active = 1 AND is_listed = 1 "
                    "ORDER BY day_volume DESC"
                )
            ).mappings().all()
        ]
        by_sector = [
            dict(r)
            for r in conn.execute(
                text("SELECT * FROM v_sector_performance ORDER BY total_day_volume DESC")
            ).mappings().all()
        ]
    return {"by_stock": by_stock, "by_sector": by_sector}


# ======================== ADMIN OPERATIONS ========================

def list_sectors(db: DatabaseManager) -> List[Dict[str, Any]]:
    with db.connection() as conn:
        return [
            dict(r)
            for r in conn.execute(text("SELECT sector_id, name FROM sectors ORDER BY name ASC")).mappings().all()
        ]


def create_company(
    db: DatabaseManager,
    name: str,
    sector_id: int,
    description: Optional[str],
    listed_on: date,
) -> Dict[str, Any]:
    try:
        with db.transaction() as conn:
            conn.execute(
                text(
                    "INSERT INTO companies (name, sector_id, description, listed_on, is_listed) "
                    "VALUES (:name, :sec, :desc, :listed, 1)"
                ),
                {"name": name.strip(), "sec": sector_id, "desc": description, "listed": listed_on},
            )
            cid = int(conn.execute(text("SELECT LAST_INSERT_ID()")).scalar())
            row = conn.execute(
                text(
                    "SELECT c.*, s.name AS sector_name FROM companies c "
                    "INNER JOIN sectors s ON s.sector_id = c.sector_id WHERE c.company_id = :cid"
                ),
                {"cid": cid},
            ).mappings().first()
            return dict(row)
    except INTEGRITY_ERRORS as exc:
        errno, msg = extract_mysql_error(exc)
        if errno == 1062:
            raise HTTPException(status_code=409, detail="Company name already exists") from exc
        raise HTTPException(status_code=400, detail=msg) from exc


def update_company(
    db: DatabaseManager,
    company_id: int,
    name: Optional[str] = None,
    sector_id: Optional[int] = None,
    description: Optional[str] = None,
    is_listed: Optional[bool] = None,
) -> Dict[str, Any]:
    fields = []
    params: Dict[str, Any] = {"cid": company_id}
    if name is not None:
        fields.append("name = :name")
        params["name"] = name.strip()
    if sector_id is not None:
        fields.append("sector_id = :sec")
        params["sec"] = sector_id
    if description is not None:
        fields.append("description = :desc")
        params["desc"] = description
    if is_listed is not None:
        fields.append("is_listed = :listed")
        params["listed"] = 1 if is_listed else 0

    if not fields:
        raise HTTPException(status_code=400, detail="No fields supplied to update")

    try:
        with db.transaction() as conn:
            res = conn.execute(
                text(f"UPDATE companies SET {', '.join(fields)} WHERE company_id = :cid"),
                params,
            )
            if res.rowcount == 0:
                raise HTTPException(status_code=404, detail="Company not found")
            row = conn.execute(
                text(
                    "SELECT c.*, s.name AS sector_name FROM companies c "
                    "INNER JOIN sectors s ON s.sector_id = c.sector_id WHERE c.company_id = :cid"
                ),
                {"cid": company_id},
            ).mappings().first()
            return dict(row)
    except INTEGRITY_ERRORS as exc:
        _, msg = extract_mysql_error(exc)
        raise HTTPException(status_code=400, detail=msg) from exc


def soft_delist_company(db: DatabaseManager, company_id: int) -> Dict[str, Any]:
    with db.transaction() as conn:
        res = conn.execute(
            text("UPDATE companies SET is_listed = 0 WHERE company_id = :cid"),
            {"cid": company_id},
        )
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="Company not found")
        conn.execute(
            text("UPDATE stocks SET is_active = 0 WHERE company_id = :cid"),
            {"cid": company_id},
        )
    return {"company_id": company_id, "is_listed": False}


def create_stock(
    db: DatabaseManager,
    company_id: int,
    ticker: str,
    initial_price: float,
    tick_size: float = 0.05,
    lot_size: int = 1,
    total_shares: int = 1000000,
    price_source: str = "FEED",
) -> Dict[str, Any]:
    try:
        with db.transaction() as conn:
            conn.execute(
                text(
                    """
                    INSERT INTO stocks (
                        company_id, ticker, tick_size, lot_size, total_shares,
                        current_price, prev_close, day_open, day_high, day_low, day_volume, price_source, is_active
                    )
                    VALUES (
                        :cid, :ticker, :tsize, :lsize, :shares,
                        :p, :p, :p, :p, :p, 0.0000, :psrc, 1
                    )
                    """
                ),
                {
                    "cid": company_id,
                    "ticker": ticker.strip().upper(),
                    "tsize": tick_size,
                    "lsize": lot_size,
                    "shares": total_shares,
                    "p": initial_price,
                    "psrc": price_source.upper(),
                },
            )
            sid = int(conn.execute(text("SELECT LAST_INSERT_ID()")).scalar())
            row = conn.execute(
                text("SELECT * FROM v_market_overview WHERE stock_id = :sid"),
                {"sid": sid},
            ).mappings().first()
            return dict(row)
    except INTEGRITY_ERRORS as exc:
        errno, msg = extract_mysql_error(exc)
        if errno == 1062:
            raise HTTPException(status_code=409, detail="Ticker already exists") from exc
        raise HTTPException(status_code=400, detail=msg) from exc


def update_stock(
    db: DatabaseManager,
    stock_id: int,
    tick_size: Optional[float] = None,
    lot_size: Optional[int] = None,
    price_source: Optional[str] = None,
    is_active: Optional[bool] = None,
) -> Dict[str, Any]:
    fields = []
    params: Dict[str, Any] = {"sid": stock_id}
    if tick_size is not None:
        fields.append("tick_size = :tsize")
        params["tsize"] = tick_size
    if lot_size is not None:
        fields.append("lot_size = :lsize")
        params["lsize"] = lot_size
    if price_source is not None:
        fields.append("price_source = :psrc")
        params["psrc"] = price_source.upper()
    if is_active is not None:
        fields.append("is_active = :act")
        params["act"] = 1 if is_active else 0

    if not fields:
        raise HTTPException(status_code=400, detail="No fields supplied to update")

    with db.transaction() as conn:
        res = conn.execute(
            text(f"UPDATE stocks SET {', '.join(fields)} WHERE stock_id = :sid"),
            params,
        )
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="Stock not found")
        row = conn.execute(
            text("SELECT * FROM v_market_overview WHERE stock_id = :sid"),
            {"sid": stock_id},
        ).mappings().first()
        return dict(row)


def soft_deactivate_stock(db: DatabaseManager, stock_id: int) -> Dict[str, Any]:
    with db.transaction() as conn:
        res = conn.execute(
            text("UPDATE stocks SET is_active = 0 WHERE stock_id = :sid"),
            {"sid": stock_id},
        )
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="Stock not found")
    return {"stock_id": stock_id, "is_active": False}


def declare_dividend(db: DatabaseManager, stock_id: int, amount_per_share: float) -> Dict[str, Any]:
    def _op() -> Dict[str, Any]:
        with db.connection() as conn:
            raw = conn.connection
            cur = raw.cursor()
            try:
                cur.execute("CALL sp_declare_dividend(%s, %s, @did)", (stock_id, amount_per_share))
                cur.execute("SELECT @did")
                did = int(cur.fetchone()[0])
                raw.commit()
            except Exception:
                raw.rollback()
                raise
            finally:
                cur.close()
            row = conn.execute(
                text(
                    "SELECT d.*, s.ticker FROM dividends d "
                    "INNER JOIN stocks s ON s.stock_id = d.stock_id WHERE d.dividend_id = :did"
                ),
                {"did": did},
            ).mappings().first()
            return dict(row)

    try:
        return run_with_deadlock_retry(_op)
    except DB_ERRORS as exc:
        errno, msg = extract_mysql_error(exc)
        if errno == 1644:
            raise HTTPException(status_code=400, detail=msg) from exc
        raise HTTPException(status_code=500, detail=msg) from exc


def pay_dividend(db: DatabaseManager, dividend_id: int) -> Dict[str, Any]:
    def _op() -> Dict[str, Any]:
        with db.connection() as conn:
            raw = conn.connection
            cur = raw.cursor()
            try:
                cur.execute("CALL sp_pay_dividend(%s)", (dividend_id,))
                cols = [d[0] for d in cur.description] if cur.description else []
                row = cur.fetchone()
                summary = dict(zip(cols, row)) if row else {}
                while cur.nextset():
                    pass
                raw.commit()
                return summary
            except Exception:
                raw.rollback()
                raise
            finally:
                cur.close()

    try:
        return run_with_deadlock_retry(_op)
    except DB_ERRORS as exc:
        errno, msg = extract_mysql_error(exc)
        if errno == 1644:
            raise HTTPException(status_code=400, detail=msg) from exc
        raise HTTPException(status_code=500, detail=msg) from exc


def list_dividends(db: DatabaseManager, limit: int = 50) -> List[Dict[str, Any]]:
    with db.connection() as conn:
        return [
            dict(r)
            for r in conn.execute(
                text(
                    "SELECT d.*, s.ticker FROM dividends d "
                    "INNER JOIN stocks s ON s.stock_id = d.stock_id "
                    "ORDER BY d.dividend_id DESC LIMIT :lim"
                ),
                {"lim": limit},
            ).mappings().all()
        ]


def run_end_of_day(db: DatabaseManager) -> Dict[str, Any]:
    def _op() -> Dict[str, Any]:
        with db.connection() as conn:
            raw = conn.connection
            cur = raw.cursor()
            try:
                cur.execute("CALL sp_end_of_day()")
                cols = [d[0] for d in cur.description] if cur.description else []
                row = cur.fetchone()
                summary = dict(zip(cols, row)) if row else {}
                while cur.nextset():
                    pass
                raw.commit()
                return summary
            except Exception:
                raw.rollback()
                raise
            finally:
                cur.close()

    try:
        return run_with_deadlock_retry(_op)
    except DB_ERRORS as exc:
        errno, msg = extract_mysql_error(exc)
        if errno == 1644:
            raise HTTPException(status_code=400, detail=msg) from exc
        raise HTTPException(status_code=500, detail=msg) from exc
