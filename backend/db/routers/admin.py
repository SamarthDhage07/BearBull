"""Admin API routes (ADMIN role required): companies, stocks, dividends, end-of-day."""

from __future__ import annotations

from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from db.auth import require_admin
from db.pool import DatabaseManager, require_db
from db.repo import analytics_admin as repo

router = APIRouter(prefix="/api/admin", tags=["admin"])


class CreateCompanyRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=160)
    sector_id: int = Field(..., ge=1)
    description: Optional[str] = None
    listed_on: date = Field(default_factory=date.today)


class UpdateCompanyRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=160)
    sector_id: Optional[int] = Field(default=None, ge=1)
    description: Optional[str] = None
    is_listed: Optional[bool] = None


class CreateStockRequest(BaseModel):
    company_id: int = Field(..., ge=1)
    ticker: str = Field(..., min_length=1, max_length=24)
    initial_price: float = Field(..., gt=0)
    tick_size: float = Field(default=0.05, gt=0)
    lot_size: int = Field(default=1, ge=1)
    total_shares: int = Field(default=1000000, ge=1)
    price_source: str = Field(default="FEED", pattern="^(ENGINE|FEED|engine|feed)$")


class UpdateStockRequest(BaseModel):
    tick_size: Optional[float] = Field(default=None, gt=0)
    lot_size: Optional[int] = Field(default=None, ge=1)
    price_source: Optional[str] = Field(default=None, pattern="^(ENGINE|FEED|engine|feed)$")
    is_active: Optional[bool] = None


class DeclareDividendRequest(BaseModel):
    stock_id: int = Field(..., ge=1)
    amount_per_share: float = Field(..., gt=0)


@router.get("/sectors")
async def list_sectors(
    _admin: dict = Depends(require_admin),
    db: DatabaseManager = Depends(require_db),
):
    return {"items": repo.list_sectors(db)}


@router.post("/companies", status_code=201)
async def create_company(
    payload: CreateCompanyRequest,
    _admin: dict = Depends(require_admin),
    db: DatabaseManager = Depends(require_db),
):
    return repo.create_company(
        db,
        name=payload.name,
        sector_id=payload.sector_id,
        description=payload.description,
        listed_on=payload.listed_on,
    )


@router.put("/companies/{company_id}")
async def update_company(
    company_id: int,
    payload: UpdateCompanyRequest,
    _admin: dict = Depends(require_admin),
    db: DatabaseManager = Depends(require_db),
):
    return repo.update_company(
        db,
        company_id=company_id,
        name=payload.name,
        sector_id=payload.sector_id,
        description=payload.description,
        is_listed=payload.is_listed,
    )


@router.delete("/companies/{company_id}")
async def delist_company(
    company_id: int,
    _admin: dict = Depends(require_admin),
    db: DatabaseManager = Depends(require_db),
):
    return repo.soft_delist_company(db, company_id)


@router.post("/stocks", status_code=201)
async def create_stock(
    payload: CreateStockRequest,
    _admin: dict = Depends(require_admin),
    db: DatabaseManager = Depends(require_db),
):
    return repo.create_stock(
        db,
        company_id=payload.company_id,
        ticker=payload.ticker,
        initial_price=payload.initial_price,
        tick_size=payload.tick_size,
        lot_size=payload.lot_size,
        total_shares=payload.total_shares,
        price_source=payload.price_source,
    )


@router.put("/stocks/{stock_id}")
async def update_stock(
    stock_id: int,
    payload: UpdateStockRequest,
    _admin: dict = Depends(require_admin),
    db: DatabaseManager = Depends(require_db),
):
    return repo.update_stock(
        db,
        stock_id=stock_id,
        tick_size=payload.tick_size,
        lot_size=payload.lot_size,
        price_source=payload.price_source,
        is_active=payload.is_active,
    )


@router.delete("/stocks/{stock_id}")
async def deactivate_stock(
    stock_id: int,
    _admin: dict = Depends(require_admin),
    db: DatabaseManager = Depends(require_db),
):
    return repo.soft_deactivate_stock(db, stock_id)


@router.get("/dividends")
async def list_dividends(
    _admin: dict = Depends(require_admin),
    db: DatabaseManager = Depends(require_db),
):
    return {"items": repo.list_dividends(db)}


@router.post("/dividends", status_code=201)
async def declare_dividend(
    payload: DeclareDividendRequest,
    _admin: dict = Depends(require_admin),
    db: DatabaseManager = Depends(require_db),
):
    return repo.declare_dividend(db, payload.stock_id, payload.amount_per_share)


@router.post("/dividends/{dividend_id}/pay")
async def pay_dividend(
    dividend_id: int,
    _admin: dict = Depends(require_admin),
    db: DatabaseManager = Depends(require_db),
):
    return repo.pay_dividend(db, dividend_id)


@router.post("/eod")
async def trigger_eod(
    _admin: dict = Depends(require_admin),
    db: DatabaseManager = Depends(require_db),
):
    return repo.run_end_of_day(db)
