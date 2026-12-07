"""Wallet API routes: balance summary, deposit, withdraw, and paginated ledger."""

from __future__ import annotations

from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from db.auth import get_current_user
from db.pool import DatabaseManager, require_db
from db.repo import auth_wallet as repo

router = APIRouter(prefix="/api/wallet", tags=["wallet"])


class WalletAmountRequest(BaseModel):
    amount: float = Field(..., gt=0, le=100000000)
    description: Optional[str] = Field(default=None, max_length=255)


class WalletSummaryResponse(BaseModel):
    wallet_id: int
    user_id: int
    balance: float
    reserved_balance: float
    available_balance: float
    currency: str
    updated_at: datetime


class WalletTransactionItem(BaseModel):
    wtx_id: int
    wallet_id: int
    txn_type: str
    amount: float
    balance_after: float
    running_ledger_balance: float
    order_id: Optional[int] = None
    trade_id: Optional[int] = None
    description: Optional[str] = None
    created_at: datetime


class WalletTransactionsResponse(BaseModel):
    items: List[WalletTransactionItem]
    total: int
    limit: int
    offset: int


def _to_wallet_resp(w: dict) -> WalletSummaryResponse:
    return WalletSummaryResponse(
        wallet_id=w["wallet_id"],
        user_id=w["user_id"],
        balance=float(w["balance"]),
        reserved_balance=float(w["reserved_balance"]),
        available_balance=float(w["available_balance"]),
        currency=w["currency"],
        updated_at=w["updated_at"],
    )


@router.get("", response_model=WalletSummaryResponse)
async def get_wallet(
    current_user: dict = Depends(get_current_user),
    db: DatabaseManager = Depends(require_db),
):
    return _to_wallet_resp(repo.get_wallet_summary(db, current_user["user_id"]))


@router.post("/deposit", response_model=WalletSummaryResponse)
async def deposit(
    payload: WalletAmountRequest,
    current_user: dict = Depends(get_current_user),
    db: DatabaseManager = Depends(require_db),
):
    w = repo.wallet_deposit(
        db,
        current_user["user_id"],
        payload.amount,
        payload.description or "Cash deposit",
    )
    return _to_wallet_resp(w)


@router.post("/withdraw", response_model=WalletSummaryResponse)
async def withdraw(
    payload: WalletAmountRequest,
    current_user: dict = Depends(get_current_user),
    db: DatabaseManager = Depends(require_db),
):
    w = repo.wallet_withdraw(
        db,
        current_user["user_id"],
        payload.amount,
        payload.description or "Cash withdrawal",
    )
    return _to_wallet_resp(w)


@router.get("/transactions", response_model=WalletTransactionsResponse)
async def get_transactions(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    current_user: dict = Depends(get_current_user),
    db: DatabaseManager = Depends(require_db),
):
    res = repo.list_wallet_transactions(db, current_user["user_id"], limit=limit, offset=offset)
    return WalletTransactionsResponse(
        items=[
            WalletTransactionItem(
                wtx_id=r["wtx_id"],
                wallet_id=r["wallet_id"],
                txn_type=r["txn_type"],
                amount=float(r["amount"]),
                balance_after=float(r["balance_after"]),
                running_ledger_balance=float(r["running_ledger_balance"]),
                order_id=r["order_id"],
                trade_id=r["trade_id"],
                description=r["description"],
                created_at=r["created_at"],
            )
            for r in res["items"]
        ],
        total=res["total"],
        limit=res["limit"],
        offset=res["offset"],
    )
