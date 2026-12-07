"""Order placement, listing, detail, and cancellation API routes."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from db.auth import get_current_user
from db.pool import DatabaseManager, require_db
from db.repo import trading as repo

router = APIRouter(prefix="/api/orders", tags=["orders"])


class PlaceOrderRequest(BaseModel):
    stock_id: int = Field(..., ge=1)
    side: str = Field(..., pattern="^(BUY|SELL|buy|sell)$")
    order_type: str = Field(..., pattern="^(MARKET|LIMIT|market|limit)$")
    time_in_force: str = Field(default="DAY", pattern="^(DAY|GTC|IOC|day|gtc|ioc)$")
    quantity: float = Field(..., gt=0, le=1000000)
    limit_price: Optional[float] = Field(default=None, gt=0)


@router.post("", status_code=201)
async def create_order(
    payload: PlaceOrderRequest,
    current_user: dict = Depends(get_current_user),
    db: DatabaseManager = Depends(require_db),
):
    return repo.place_order(
        db,
        user_id=current_user["user_id"],
        stock_id=payload.stock_id,
        side=payload.side.upper(),
        order_type=payload.order_type.upper(),
        time_in_force=payload.time_in_force.upper(),
        quantity=payload.quantity,
        limit_price=payload.limit_price,
    )


@router.get("")
async def list_orders(
    status: Optional[str] = Query(default=None),
    stock_id: Optional[int] = Query(default=None, ge=1),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    current_user: dict = Depends(get_current_user),
    db: DatabaseManager = Depends(require_db),
):
    return repo.list_user_orders(
        db,
        user_id=current_user["user_id"],
        status=status,
        stock_id=stock_id,
        limit=limit,
        offset=offset,
    )


@router.get("/{order_id}")
async def get_order(
    order_id: int,
    current_user: dict = Depends(get_current_user),
    db: DatabaseManager = Depends(require_db),
):
    order = repo.get_order_by_id(db, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if order["user_id"] != current_user["user_id"] and current_user["role"] != "ADMIN":
        raise HTTPException(status_code=403, detail="Not authorized to view this order")
    return order


@router.delete("/{order_id}")
async def cancel_order(
    order_id: int,
    current_user: dict = Depends(get_current_user),
    db: DatabaseManager = Depends(require_db),
):
    return repo.cancel_order(db, current_user["user_id"], order_id)
