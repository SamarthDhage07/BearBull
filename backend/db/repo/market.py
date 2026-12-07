"""Repository queries for market overview, stocks, OHLCV history, order book, movers, and search."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import HTTPException
from sqlalchemy import text

from db.pool import DatabaseManager

_VALID_INTERVALS = {"TICK", "1M", "5M", "1D"}


def list_stocks(db: DatabaseManager, limit: int = 100, offset: int = 0) -> Dict[str, Any]:
    with db.connection() as conn:
        total = conn.execute(
            text("SELECT COUNT(*) FROM v_market_overview WHERE is_active = 1 AND is_listed = 1")
        ).scalar() or 0
        rows = [
            dict(r)
            for r in conn.execute(
                text(
                    "SELECT * FROM v_market_overview "
                    "WHERE is_active = 1 AND is_listed = 1 "
                    "ORDER BY stock_id ASC LIMIT :lim OFFSET :off"
                ),
                {"lim": limit, "off": offset},
            ).mappings().all()
        ]
        return {"items": rows, "total": int(total), "limit": limit, "offset": offset}


def get_stock_detail(db: DatabaseManager, stock_id: int) -> Dict[str, Any]:
    with db.connection() as conn:
        row = conn.execute(
            text("SELECT * FROM v_market_overview WHERE stock_id = :sid LIMIT 1"),
            {"sid": stock_id},
        ).mappings().first()
        if not row:
            raise HTTPException(status_code=404, detail="Stock not found")
        return dict(row)


def get_stock_history(
    db: DatabaseManager,
    stock_id: int,
    interval: str = "1D",
    from_ts: Optional[datetime] = None,
    to_ts: Optional[datetime] = None,
    limit: int = 365,
) -> Dict[str, Any]:
    iv = interval.upper()
    if iv not in _VALID_INTERVALS:
        raise HTTPException(status_code=400, detail=f"Invalid interval '{interval}'. Use one of {sorted(_VALID_INTERVALS)}")

    # Ensure stock exists
    get_stock_detail(db, stock_id)

    clauses = ["stock_id = :sid", "interval_type = :iv"]
    params: Dict[str, Any] = {"sid": stock_id, "iv": iv, "lim": limit}
    if from_ts is not None:
        clauses.append("bucket_start >= :from_ts")
        params["from_ts"] = from_ts
    if to_ts is not None:
        clauses.append("bucket_start <= :to_ts")
        params["to_ts"] = to_ts

    where_sql = " AND ".join(clauses)
    with db.connection() as conn:
        rows = [
            dict(r)
            for r in conn.execute(
                text(
                    f"SELECT price_id, stock_id, run_id, interval_type, bucket_start, sim_ts_ns, "
                    f"open, high, low, close, volume, trade_count "
                    f"FROM stock_price_history WHERE {where_sql} "
                    f"ORDER BY bucket_start DESC LIMIT :lim"
                ),
                params,
            ).mappings().all()
        ]
    rows.reverse()
    return {"stock_id": stock_id, "interval": iv, "items": rows}


def get_orderbook_depth(db: DatabaseManager, stock_id: int, depth: int = 15) -> Dict[str, Any]:
    stock = get_stock_detail(db, stock_id)
    with db.connection() as conn:
        bids = [
            dict(r)
            for r in conn.execute(
                text(
                    "SELECT price, remaining_quantity AS quantity, order_count "
                    "FROM v_order_book_depth WHERE stock_id = :sid AND side = 'BUY' "
                    "ORDER BY price DESC LIMIT :lim"
                ),
                {"sid": stock_id, "lim": depth},
            ).mappings().all()
        ]
        asks = [
            dict(r)
            for r in conn.execute(
                text(
                    "SELECT price, remaining_quantity AS quantity, order_count "
                    "FROM v_order_book_depth WHERE stock_id = :sid AND side = 'SELL' "
                    "ORDER BY price ASC LIMIT :lim"
                ),
                {"sid": stock_id, "lim": depth},
            ).mappings().all()
        ]
    return {
        "stock_id": stock_id,
        "ticker": stock["ticker"],
        "current_price": float(stock["current_price"]),
        "price_source": stock["price_source"],
        "bids": bids,
        "asks": asks,
    }


def get_market_overview(db: DatabaseManager) -> List[Dict[str, Any]]:
    with db.connection() as conn:
        return [
            dict(r)
            for r in conn.execute(
                text(
                    "SELECT * FROM v_market_overview "
                    "WHERE is_active = 1 AND is_listed = 1 "
                    "ORDER BY day_volume DESC"
                )
            ).mappings().all()
        ]


def get_top_movers(db: DatabaseManager, limit: int = 5) -> Dict[str, Any]:
    with db.connection() as conn:
        gainers = [
            dict(r)
            for r in conn.execute(
                text("SELECT * FROM v_top_movers ORDER BY gainer_rank ASC LIMIT :lim"),
                {"lim": limit},
            ).mappings().all()
        ]
        losers = [
            dict(r)
            for r in conn.execute(
                text("SELECT * FROM v_top_movers ORDER BY loser_rank ASC LIMIT :lim"),
                {"lim": limit},
            ).mappings().all()
        ]
    return {"gainers": gainers, "losers": losers}


def get_sector_performance(db: DatabaseManager) -> List[Dict[str, Any]]:
    with db.connection() as conn:
        return [
            dict(r)
            for r in conn.execute(
                text("SELECT * FROM v_sector_performance ORDER BY avg_change_pct DESC")
            ).mappings().all()
        ]


def search_companies_and_stocks(db: DatabaseManager, q: str, limit: int = 20) -> List[Dict[str, Any]]:
    term = q.strip()
    if not term:
        return []
    with db.connection() as conn:
        rows = [
            dict(r)
            for r in conn.execute(
                text(
                    """
                    SELECT
                        s.stock_id,
                        s.ticker,
                        c.company_id,
                        c.name AS company_name,
                        sec.name AS sector_name,
                        s.current_price,
                        fn_day_change_pct(s.stock_id) AS day_change_pct,
                        s.price_source,
                        MATCH(c.name, c.description) AGAINST(:q IN NATURAL LANGUAGE MODE) AS relevance
                    FROM stocks s
                    INNER JOIN companies c ON c.company_id = s.company_id
                    INNER JOIN sectors sec ON sec.sector_id = c.sector_id
                    WHERE s.is_active = 1 AND c.is_listed = 1
                      AND (
                          UPPER(s.ticker) LIKE CONCAT(UPPER(:q), '%')
                          OR UPPER(c.name) LIKE CONCAT('%', UPPER(:q), '%')
                          OR MATCH(c.name, c.description) AGAINST(:q IN NATURAL LANGUAGE MODE)
                      )
                    ORDER BY (UPPER(s.ticker) = UPPER(:q)) DESC, relevance DESC, s.ticker ASC
                    LIMIT :lim
                    """
                ),
                {"q": term, "lim": limit},
            ).mappings().all()
        ]
    return rows
