"""Operational endpoints for the BearBull DBMS layer."""

from __future__ import annotations

from fastapi import APIRouter

from db.pool import db_manager

router = APIRouter(prefix="/api/db", tags=["database-ops"])


@router.get("/health")
async def db_health():
    """Returns database connection status and persistence sink counters."""
    status = db_manager.health_check()
    # Sink metrics will be attached once PersistenceSink is initialized (Phase 3+)
    sink = getattr(db_manager, "sink", None)
    if sink is not None and hasattr(sink, "stats"):
        status["sink"] = sink.stats()
    else:
        status["sink"] = {"active": False, "queued": 0, "written": 0, "dropped": 0}
    return status
