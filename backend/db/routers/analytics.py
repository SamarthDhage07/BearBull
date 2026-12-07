"""Analytics API routes: user/agent leaderboards, stock analytics, sector performance, volume."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, Query

from db.pool import DatabaseManager, require_db
from db.repo import analytics_admin as repo
from db.repo import market as market_repo

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


@router.get("/leaderboard")
async def user_leaderboard(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: DatabaseManager = Depends(require_db),
):
    return repo.get_user_leaderboard(db, limit=limit, offset=offset)


@router.get("/agents")
async def agent_leaderboard(
    run_id: Optional[int] = Query(default=None, ge=1),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: DatabaseManager = Depends(require_db),
):
    return repo.get_agent_leaderboard(db, run_id=run_id, limit=limit, offset=offset)


@router.get("/stock/{stock_id}")
async def stock_analytics(
    stock_id: int,
    interval: str = Query(default="1D"),
    from_ts: Optional[datetime] = Query(default=None, alias="from"),
    to_ts: Optional[datetime] = Query(default=None, alias="to"),
    db: DatabaseManager = Depends(require_db),
):
    return repo.get_stock_analytics(db, stock_id=stock_id, interval=interval, from_ts=from_ts, to_ts=to_ts)


@router.get("/sector-performance")
async def sector_performance(db: DatabaseManager = Depends(require_db)):
    return {"items": market_repo.get_sector_performance(db)}


@router.get("/volume")
async def volume_analytics(db: DatabaseManager = Depends(require_db)):
    return repo.get_volume_breakdown(db)
