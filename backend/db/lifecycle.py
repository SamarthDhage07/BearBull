"""FastAPI startup/shutdown lifecycle integration for BearBull DBMS layer."""

from __future__ import annotations

from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI

from db.config import get_settings
from db.feed import PriceFeedAdapter
from db.migrate import apply_migrations, ensure_database_exists
from db.pool import db_manager
from db.repo.trading import check_feed_limit_orders
from db.routers.auth import router as auth_router
from db.routers.market import router as market_router
from db.routers.ops import router as db_ops_router
from db.routers.orders import router as orders_router
from db.routers.portfolio import router as portfolio_router
from db.routers.wallet import router as wallet_router
from db.sink import PersistenceSink

logger = logging.getLogger("bearbull.db.lifecycle")


def register_db_layer(app: FastAPI) -> None:
    """Registers DB routers and non-crashing lifespan startup/shutdown hooks."""
    app.include_router(db_ops_router)
    app.include_router(auth_router)
    app.include_router(wallet_router)
    app.include_router(market_router)
    app.include_router(orders_router)
    app.include_router(portfolio_router)

    prev_lifespan = app.router.lifespan_context

    @asynccontextmanager
    async def _db_lifespan(target_app: FastAPI):
        settings = get_settings()
        sink: PersistenceSink | None = None
        feed: PriceFeedAdapter | None = None

        if not settings.db_enabled:
            logger.info("BEARBULL_DB_ENABLED=false; running in memory-only mode.")
        else:
            try:
                eng = db_manager.init_engine()
                if eng is not None:
                    try:
                        ensure_database_exists(settings)
                    except Exception as exc:
                        logger.debug("ensure_database_exists skipped: %s", exc)
                    applied = apply_migrations(eng)
                    if applied:
                        logger.info("Applied DB migrations: %s", applied)

                    sink = PersistenceSink(db_manager, settings=settings)
                    sink.start()
                    db_manager.sink = sink  # type: ignore[attr-defined]

                    if settings.feed_enabled:
                        feed = PriceFeedAdapter(
                            db_manager,
                            sink,
                            on_price_update=lambda sid, price: check_feed_limit_orders(db_manager, sid, price),
                        )
                        feed.start(interval_ms=settings.feed_interval_ms)
                        db_manager.feed = feed  # type: ignore[attr-defined]
            except Exception as exc:
                # Ground rule 3: never crash startup because of the DB
                logger.warning("MySQL unavailable during startup; continuing degraded: %s", exc)

        async with prev_lifespan(target_app) as state:
            try:
                yield state
            finally:
                if feed is not None:
                    try:
                        await feed.stop()
                    except Exception as exc:
                        logger.warning("Error stopping PriceFeedAdapter: %s", exc)
                if sink is not None:
                    try:
                        sink.stop(timeout=5.0)
                    except Exception as exc:
                        logger.warning("Error flushing PersistenceSink on shutdown: %s", exc)
                db_manager.sink = None  # type: ignore[attr-defined]
                db_manager.feed = None  # type: ignore[attr-defined]
                db_manager.dispose()

    app.router.lifespan_context = _db_lifespan
