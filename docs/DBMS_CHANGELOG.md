# BearBull DBMS Integration Changelog

Every existing file modified during the MySQL DBMS integration is recorded below with the exact reason and scope.

## Modified Existing Files

### Phase 1 — DB Foundation
- `backend/requirements.txt`: Added minimal DBMS, pooling, auth, and env dependencies (`SQLAlchemy`, `PyMySQL`, `cryptography`, `PyJWT`, `argon2-cffi`, `python-dotenv`).
- `backend/api.py`: Added `from db.lifecycle import register_db_layer` and `register_db_layer(app)` prior to static file mounting so DB routers and non-crashing startup/shutdown hooks integrate without rewriting existing routes.
