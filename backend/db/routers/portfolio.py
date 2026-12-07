"""Portfolio, holdings, P&L, transaction history, and recent trades API routes."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, Query

from db.auth import get_current_user
from db.pool import DatabaseManager, require_db
from db.repo import trading as repo

router = APIRouter(tags=["portfolio-and-trades"])


@router.get("/api/portfolio")
async def portfolio_summary(
    current_user: dict = Depends(get_current_user),
    db: DatabaseManager = Depends(require_db),
):
    return repo.get_portfolio_summary(db, current_user["user_id"])


@router.get("/api/portfolio/holdings")
async def portfolio_holdings(
    current_user: dict = Depends(get_current_user),
    db: DatabaseManager = Depends(require_db),
):
    return {"items": repo.get_portfolio_holdings(db, current_user["user_id"])}


@router.get("/api/portfolio/pnl")
async def portfolio_pnl(
    current_user: dict = Depends(get_current_user),
    db: DatabaseManager = Depends(require_db),
):
    summary = repo.get_portfolio_summary(db, current_user["user_id"])
    holdings = repo.get_portfolio_holdings(db, current_user["user_id"])
    return {
        "user_id": current_user["user_id"],
        "realized_pnl": float(summary["realized_pnl"]),
        "unrealized_pnl": float(summary["unrealized_pnl"]),
        "total_pnl": float(summary["total_pnl"]),
        "total_equity": float(summary["total_equity"]),
        "holdings": holdings,
    }


@router.get("/api/portfolio/history")
async def portfolio_history(
    limit: int = Query(default=90, ge=1, le=365),
    current_user: dict = Depends(get_current_user),
    db: DatabaseManager = Depends(require_db),
):
    return {"items": repo.get_portfolio_history(db, current_user["user_id"], limit=limit)}


@router.get("/api/portfolio/allocation")
async def portfolio_allocation(
    current_user: dict = Depends(get_current_user),
    db: DatabaseManager = Depends(require_db),
):
    return repo.get_portfolio_allocation(db, current_user["user_id"])


@router.get("/api/transactions")
async def list_transactions(
    stock_id: Optional[int] = Query(default=None, ge=1),
    side: Optional[str] = Query(default=None, pattern="^(BUY|SELL|buy|sell)$"),
    from_ts: Optional[datetime] = Query(default=None, alias="from"),
    to_ts: Optional[datetime] = Query(default=None, alias="to"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    current_user: dict = Depends(get_current_user),
    db: DatabaseManager = Depends(require_db),
):
    return repo.list_user_transactions(
        db,
        user_id=current_user["user_id"],
        stock_id=stock_id,
        side=side,
        from_ts=from_ts,
        to_ts=to_ts,
        limit=limit,
        offset=offset,
    )


@router.get("/api/trades/recent")
async def recent_trades(
    stock_id: Optional[int] = Query(default=None, ge=1),
    limit: int = Query(default=50, ge=1, le=200),
    db: DatabaseManager = Depends(require_db),
):
    return {"items": repo.list_recent_trades(db, stock_id=stock_id, limit=limit)}
