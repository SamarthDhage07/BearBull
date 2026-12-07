"""Repository methods for user authentication and wallet ledger operations."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import HTTPException
from sqlalchemy import text

from db.pool import DB_ERRORS, INTEGRITY_ERRORS, DatabaseManager, extract_mysql_error, run_with_deadlock_retry


def register_user(
    db: DatabaseManager,
    username: str,
    email: str,
    password_hash: str,
    role: str = "TRADER",
) -> Dict[str, Any]:
    def _op() -> Dict[str, Any]:
        with db.connection() as conn:
            raw = conn.connection
            cur = raw.cursor()
            try:
                cur.execute(
                    "CALL sp_register_user(%s, %s, %s, %s, @out_uid)",
                    (username, email, password_hash, role),
                )
                cur.execute("SELECT @out_uid")
                user_id = cur.fetchone()[0]
                raw.commit()
            except Exception:
                raw.rollback()
                raise
            finally:
                cur.close()

            row = conn.execute(
                text(
                    "SELECT u.user_id, u.username, u.email, u.role, u.is_active, u.created_at, "
                    "w.wallet_id, w.balance, w.reserved_balance, fn_available_balance(u.user_id) AS available_balance "
                    "FROM users u INNER JOIN wallets w ON w.user_id = u.user_id "
                    "WHERE u.user_id = :uid"
                ),
                {"uid": user_id},
            ).mappings().first()
            return dict(row)

    try:
        return run_with_deadlock_retry(_op)
    except INTEGRITY_ERRORS as exc:
        errno, msg = extract_mysql_error(exc)
        if errno == 1062:
            raise HTTPException(status_code=409, detail="Username or email already registered") from exc
        raise HTTPException(status_code=400, detail=msg) from exc
    except DB_ERRORS as exc:
        errno, msg = extract_mysql_error(exc)
        if errno == 1644:
            raise HTTPException(status_code=400, detail=msg) from exc
        if errno == 1062:
            raise HTTPException(status_code=409, detail="Username or email already registered") from exc
        raise HTTPException(status_code=500, detail=msg) from exc


def get_user_by_login(db: DatabaseManager, identifier: str) -> Optional[Dict[str, Any]]:
    ident = identifier.strip()
    with db.connection() as conn:
        row = conn.execute(
            text(
                "SELECT user_id, username, email, password_hash, role, is_active, created_at, last_login_at "
                "FROM users WHERE username = :u OR email = :e LIMIT 1"
            ),
            {"u": ident, "e": ident.lower()},
        ).mappings().first()
        return dict(row) if row else None


def touch_last_login(db: DatabaseManager, user_id: int) -> None:
    with db.transaction() as conn:
        conn.execute(
            text("UPDATE users SET last_login_at = CURRENT_TIMESTAMP(6) WHERE user_id = :uid"),
            {"uid": user_id},
        )


def update_password_hash(db: DatabaseManager, user_id: int, new_hash: str) -> None:
    with db.transaction() as conn:
        conn.execute(
            text("UPDATE users SET password_hash = :ph WHERE user_id = :uid"),
            {"ph": new_hash, "uid": user_id},
        )


def get_wallet_summary(db: DatabaseManager, user_id: int) -> Dict[str, Any]:
    with db.connection() as conn:
        row = conn.execute(
            text(
                "SELECT wallet_id, user_id, balance, reserved_balance, "
                "fn_available_balance(user_id) AS available_balance, currency, updated_at "
                "FROM wallets WHERE user_id = :uid LIMIT 1"
            ),
            {"uid": user_id},
        ).mappings().first()
        if not row:
            raise HTTPException(status_code=404, detail="Wallet not found")
        return dict(row)


def wallet_deposit(db: DatabaseManager, user_id: int, amount: float, description: str = "Cash deposit") -> Dict[str, Any]:
    def _op() -> Dict[str, Any]:
        with db.connection() as conn:
            raw = conn.connection
            cur = raw.cursor()
            try:
                cur.execute("CALL sp_wallet_deposit(%s, %s, %s)", (user_id, amount, description))
                raw.commit()
            except Exception:
                raw.rollback()
                raise
            finally:
                cur.close()
        return get_wallet_summary(db, user_id)

    try:
        return run_with_deadlock_retry(_op)
    except DB_ERRORS as exc:
        errno, msg = extract_mysql_error(exc)
        if errno == 1644:
            raise HTTPException(status_code=400, detail=msg) from exc
        raise HTTPException(status_code=500, detail=msg) from exc


def wallet_withdraw(db: DatabaseManager, user_id: int, amount: float, description: str = "Cash withdrawal") -> Dict[str, Any]:
    def _op() -> Dict[str, Any]:
        with db.connection() as conn:
            raw = conn.connection
            cur = raw.cursor()
            try:
                cur.execute("CALL sp_wallet_withdraw(%s, %s, %s)", (user_id, amount, description))
                raw.commit()
            except Exception:
                raw.rollback()
                raise
            finally:
                cur.close()
        return get_wallet_summary(db, user_id)

    try:
        return run_with_deadlock_retry(_op)
    except DB_ERRORS as exc:
        errno, msg = extract_mysql_error(exc)
        if errno == 1644:
            raise HTTPException(status_code=400, detail=msg) from exc
        raise HTTPException(status_code=500, detail=msg) from exc


def list_wallet_transactions(
    db: DatabaseManager,
    user_id: int,
    limit: int = 50,
    offset: int = 0,
) -> Dict[str, Any]:
    with db.connection() as conn:
        total = conn.execute(
            text("SELECT COUNT(*) FROM v_wallet_statement WHERE user_id = :uid"),
            {"uid": user_id},
        ).scalar() or 0
        rows: List[Dict[str, Any]] = [
            dict(r)
            for r in conn.execute(
                text(
                    "SELECT wtx_id, wallet_id, user_id, txn_type, amount, balance_after, "
                    "running_ledger_balance, order_id, trade_id, description, created_at "
                    "FROM v_wallet_statement "
                    "WHERE user_id = :uid "
                    "ORDER BY created_at DESC, wtx_id DESC "
                    "LIMIT :lim OFFSET :off"
                ),
                {"uid": user_id, "lim": limit, "off": offset},
            ).mappings().all()
        ]
        return {"items": rows, "total": int(total), "limit": limit, "offset": offset}
