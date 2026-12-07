"""Authentication API routes: register, login, current user, password change."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from db.auth import (
    client_rate_key,
    create_access_token,
    get_current_user,
    hash_password,
    login_rate_limiter,
    verify_password,
)
from db.pool import DatabaseManager, require_db
from db.repo import auth_wallet as repo

router = APIRouter(prefix="/api/auth", tags=["auth"])


class RegisterRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=64)
    email: str = Field(..., min_length=5, max_length=255)
    password: str = Field(..., min_length=6, max_length=128)


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=255)
    password: str = Field(..., min_length=1, max_length=128)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=6, max_length=128)


class UserProfile(BaseModel):
    user_id: int
    username: str
    email: str
    role: str
    is_active: bool
    created_at: datetime
    last_login_at: Optional[datetime] = None


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserProfile
    wallet_balance: float


@router.post("/register", response_model=AuthResponse, status_code=201)
async def register(payload: RegisterRequest, db: DatabaseManager = Depends(require_db)):
    pw_hash = hash_password(payload.password)
    created = repo.register_user(
        db,
        username=payload.username,
        email=payload.email,
        password_hash=pw_hash,
        role="TRADER",
    )
    token = create_access_token(created["user_id"], created["username"], created["role"])
    return AuthResponse(
        access_token=token,
        user=UserProfile(
            user_id=created["user_id"],
            username=created["username"],
            email=created["email"],
            role=created["role"],
            is_active=bool(created["is_active"]),
            created_at=created["created_at"],
            last_login_at=None,
        ),
        wallet_balance=float(created["balance"]),
    )


@router.post("/login", response_model=AuthResponse)
async def login(payload: LoginRequest, request: Request, db: DatabaseManager = Depends(require_db)):
    rate_key = client_rate_key(request, payload.username)
    login_rate_limiter.check_allowed(rate_key)

    user = repo.get_user_by_login(db, payload.username)
    if not user or not user["is_active"] or not verify_password(payload.password, user["password_hash"]):
        login_rate_limiter.record_failure(rate_key)
        raise HTTPException(status_code=401, detail="Invalid username or password")

    login_rate_limiter.reset(rate_key)
    repo.touch_last_login(db, user["user_id"])
    wallet = repo.get_wallet_summary(db, user["user_id"])
    token = create_access_token(user["user_id"], user["username"], user["role"])
    return AuthResponse(
        access_token=token,
        user=UserProfile(
            user_id=user["user_id"],
            username=user["username"],
            email=user["email"],
            role=user["role"],
            is_active=bool(user["is_active"]),
            created_at=user["created_at"],
            last_login_at=user["last_login_at"],
        ),
        wallet_balance=float(wallet["balance"]),
    )


@router.get("/me", response_model=UserProfile)
async def me(current_user: dict = Depends(get_current_user)):
    return UserProfile(
        user_id=current_user["user_id"],
        username=current_user["username"],
        email=current_user["email"],
        role=current_user["role"],
        is_active=bool(current_user["is_active"]),
        created_at=current_user["created_at"],
        last_login_at=current_user.get("last_login_at"),
    )


@router.post("/change-password")
async def change_password(
    payload: ChangePasswordRequest,
    current_user: dict = Depends(get_current_user),
    db: DatabaseManager = Depends(require_db),
):
    full_user = repo.get_user_by_login(db, current_user["username"])
    if not full_user or not verify_password(payload.current_password, full_user["password_hash"]):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    repo.update_password_hash(db, current_user["user_id"], hash_password(payload.new_password))
    return {"status": "ok", "message": "Password updated successfully"}
