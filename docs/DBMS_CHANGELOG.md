# BearBull DBMS Integration Changelog

Every existing file modified during the MySQL DBMS integration is recorded below with the exact reason and scope.

## Modified Existing Files

### Phase 1 — DB Foundation
- `backend/requirements.txt`: Added minimal DBMS, pooling, auth, and env dependencies (`SQLAlchemy`, `PyMySQL`, `cryptography`, `PyJWT`, `argon2-cffi`, `python-dotenv`).
- `backend/api.py`: Added `from db.lifecycle import register_db_layer` and `register_db_layer(app)` prior to static file mounting so DB routers and non-crashing startup/shutdown hooks integrate without rewriting existing routes.

### Phase 5 — Engine and Agent Integration
- `backend/simulation.py`: Added optional `_observers` list, `add_observer()` method, and non-blocking `on_step` / `on_shock` observer hooks (guarded by `if self._observers:`) without altering PRNG, matching, or `event_log`.
- `backend/api.py`: Hooked `engine_bridge.register_run(...)` on experiment/counterfactual creation and `engine_bridge.finalize_run(...)` on simulation completion.

### Phase 7 — Frontend Terminal Screens
- `frontend/js/app.js`: Added lightweight `onViewSwitch` listener hook and `registerCommands` extension point for the `Ctrl+K` command palette without altering any existing view logic.
- `frontend/index.html`: Linked `css/db_views.css` and `js/db_terminal.js`; added `#backendBadge`, `#dbBadge`, `#userAuthChip`, header links, Live Market Trade Ticket slot, Auth modal, and the 6 DBMS views (`view-markets`, `view-wallet`, `view-portfolio`, `view-orders`, `view-analytics`, `view-admin`).

### Phase 8 — Deployment Config & Documentation
- `render.yaml`: Declared `BEARBULL_DB_ENABLED`, `MYSQL_*`, `DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRE_MINUTES`, and `PERSIST_AGENT_TRADES` env vars (`sync: false` for secrets) while keeping existing build and start commands unchanged.
- `README.md`: Added the `"Database Layer (MySQL 8.0+)"` section covering local setup, migrations/seeding, demo accounts, Render external MySQL notes, and pytest execution.
