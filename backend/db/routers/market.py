"""Market master data, overview, movers, sectors, search, and price history API routes."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Query

from db.pool import DatabaseManager, require_db
from db.repo import market as repo

router = APIRouter(prefix="/api/market", tags=["market"])


@router.get("/stocks")
async def list_stocks(
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: DatabaseManager = Depends(require_db),
):
    return repo.list_stocks(db, limit=limit, offset=offset)


@router.get("/overview")
async def market_overview(db: DatabaseManager = Depends(require_db)):
    return {"items": repo.get_market_overview(db)}


@router.get("/movers")
async def market_movers(
    limit: int = Query(default=5, ge=1, le=50),
    db: DatabaseManager = Depends(require_db),
):
    return repo.get_top_movers(db, limit=limit)


@router.get("/sectors")
async def market_sectors(db: DatabaseManager = Depends(require_db)):
    return {"items": repo.get_sector_performance(db)}


@router.get("/search")
async def market_search(
    q: str = Query(..., min_length=1, max_length=100),
    limit: int = Query(default=20, ge=1, le=100),
    db: DatabaseManager = Depends(require_db),
):
    return {"query": q, "items": repo.search_companies_and_stocks(db, q=q, limit=limit)}


@router.get("/stocks/{stock_id}")
async def get_stock(stock_id: int, db: DatabaseManager = Depends(require_db)):
    return repo.get_stock_detail(db, stock_id)


@router.get("/stocks/{stock_id}/history")
async def get_stock_history(
    stock_id: int,
    interval: str = Query(default="1D"),
    from_ts: Optional[datetime] = Query(default=None, alias="from"),
    to_ts: Optional[datetime] = Query(default=None, alias="to"),
    limit: int = Query(default=365, ge=1, le=2000),
    db: DatabaseManager = Depends(require_db),
):
    return repo.get_stock_history(db, stock_id, interval=interval, from_ts=from_ts, to_ts=to_ts, limit=limit)


@router.get("/stocks/{stock_id}/orderbook")
async def get_stock_orderbook(
    stock_id: int,
    depth: int = Query(default=15, ge=1, le=50),
    db: DatabaseManager = Depends(require_db),
):
    return repo.get_orderbook_depth(db, stock_id, depth=depth)
