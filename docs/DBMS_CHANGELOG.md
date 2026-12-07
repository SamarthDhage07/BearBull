# BearBull DBMS Integration Changelog

Every existing file modified during the MySQL DBMS integration is recorded below with the exact reason and scope.

## Modified Existing Files

### Phase 1 — DB Foundation
- `backend/requirements.txt`: Added minimal DBMS, pooling, auth, and env dependencies (`SQLAlchemy`, `PyMySQL`, `cryptography`, `PyJWT`, `argon2-cffi`, `python-dotenv`).
- `backend/api.py`: Added `from db.lifecycle import register_db_layer` and `register_db_layer(app)` prior to static file mounting so DB routers and non-crashing startup/shutdown hooks integrate without rewriting existing routes.

### Phase 5 — Engine and Agent Integration
- `backend/simulation.py`: Added optional `_observers` list, `add_observer()` method, and non-blocking `on_step` / `on_shock` observer hooks (guarded by `if self._observers:`) without altering PRNG, matching, or `event_log`.
- `backend/api.py`: Hooked `engine_bridge.register_run(...)` on experiment/counterfactual creation and `engine_bridge.finalize_run(...)` on simulation completion.
