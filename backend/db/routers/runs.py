"""Simulation runs read endpoints (/api/runs, /api/runs/{run_id})."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import text

from db.pool import DatabaseManager, require_db

router = APIRouter(prefix="/api/runs", tags=["simulation-runs"])


@router.get("")
async def list_runs(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: DatabaseManager = Depends(require_db),
):
    with db.connection() as conn:
        total = conn.execute(text("SELECT COUNT(*) FROM simulation_runs")).scalar() or 0
        rows = [
            dict(r)
            for r in conn.execute(
                text(
                    "SELECT run_id, external_run_id, experiment_code, genome_hash, seed, "
                    "status, started_at, ended_at, ticks_processed "
                    "FROM simulation_runs ORDER BY started_at DESC, run_id DESC "
                    "LIMIT :lim OFFSET :off"
                ),
                {"lim": limit, "off": offset},
            ).mappings().all()
        ]
    return {"items": rows, "total": int(total), "limit": limit, "offset": offset}


@router.get("/{run_id}")
async def get_run(run_id: int, db: DatabaseManager = Depends(require_db)):
    with db.connection() as conn:
        row = conn.execute(
            text("SELECT * FROM simulation_runs WHERE run_id = :rid LIMIT 1"),
            {"rid": run_id},
        ).mappings().first()
        if not row:
            raise HTTPException(status_code=404, detail="Simulation run not found")
        leaderboard = [
            dict(r)
            for r in conn.execute(
                text("SELECT * FROM v_leaderboard_agents WHERE run_id = :rid ORDER BY rank_pos ASC"),
                {"rid": run_id},
            ).mappings().all()
        ]
    return {"run": dict(row), "agent_leaderboard": leaderboard}
