"""Authenticated user WebSocket (/ws/user) for order, wallet, and portfolio push updates."""

from __future__ import annotations

import asyncio
from collections import defaultdict
import json
import threading
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import text

from db.auth import decode_access_token
from db.config import get_settings
from db.pool import db_manager

router = APIRouter(tags=["user-websocket"])


class UserWSManager:
    """Thread-safe registry of authenticated user WebSockets."""

    def __init__(self):
        self._connections: Dict[int, List[WebSocket]] = defaultdict(list)
        self._lock = threading.Lock()
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def set_loop(self, loop: Optional[asyncio.AbstractEventLoop]) -> None:
        self._loop = loop

    def register(self, user_id: int, ws: WebSocket) -> None:
        with self._lock:
            self._connections[user_id].append(ws)

    def unregister(self, user_id: int, ws: WebSocket) -> None:
        with self._lock:
            lst = self._connections.get(user_id)
            if lst and ws in lst:
                lst.remove(ws)

    def send_user_event(self, user_id: int, event_type: str, data: Dict[str, Any]) -> None:
        with self._lock:
            targets = list(self._connections.get(user_id, []))
        if not targets or self._loop is None:
            return
        payload = {"type": event_type, "data": data}

        async def _dispatch() -> None:
            for ws in targets:
                try:
                    await ws.send_json(payload)
                except Exception:
                    self.unregister(user_id, ws)

        try:
            asyncio.run_coroutine_threadsafe(_dispatch(), self._loop)
        except Exception:
            pass


user_ws_manager = UserWSManager()


def _authenticate_token(token: str) -> Optional[int]:
    if not get_settings().db_enabled:
        return None
    try:
        payload = decode_access_token(token)
        uid = int(payload["sub"])
        with db_manager.connection() as conn:
            row = conn.execute(
                text("SELECT user_id, is_active FROM users WHERE user_id = :uid LIMIT 1"),
                {"uid": uid},
            ).mappings().first()
        if row and row["is_active"]:
            return int(row["user_id"])
    except Exception:
        return None
    return None


@router.websocket("/ws/user")
async def user_ws_endpoint(websocket: WebSocket):
    user_ws_manager.set_loop(asyncio.get_running_loop())
    await websocket.accept()

    token = websocket.query_params.get("token")
    user_id = _authenticate_token(token) if token else None

    if user_id is None:
        try:
            raw_msg = await asyncio.wait_for(websocket.receive_text(), timeout=5.0)
            msg = json.loads(raw_msg)
            if isinstance(msg, dict) and msg.get("type") == "auth" and msg.get("token"):
                user_id = _authenticate_token(str(msg["token"]))
        except Exception:
            pass

    if user_id is None:
        await websocket.send_json({"type": "error", "detail": "Authentication required"})
        await websocket.close(code=4401)
        return

    user_ws_manager.register(user_id, websocket)
    await websocket.send_json({"type": "auth_ok", "user_id": user_id})
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        user_ws_manager.unregister(user_id, websocket)
