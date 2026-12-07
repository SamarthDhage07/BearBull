# BearBull Architecture Audit (Phase 0)

This document is the read-only Phase 0 audit of `D:\EDI PRIJECT\bearbull\bearbull`. Where the README or initial assumptions diverge from the actual source code, the source code is treated as the source of truth.

---

## 2.2.a FastAPI Routes, Middleware, CORS, Lifespan, and WebSocket

Source: [backend/api.py](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py)

### Routes
| Method | Path | Request / Query Params | Response Shape | Reference |
|---|---|---|---|---|
| `GET` | `/api/health`, `/api` | None | `{"status": "online", "system": str, "version": "1.0.0-PRD", "active_simulations": list[str]}` | [api.py:86-94](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py#L86-L94) |
| `POST` | `/api/v1/experiments` | `GenomeInput` (`name`, `seed`, `symbol`, `ticks`, `initial_price`, `matching_policy`, `agent_counts`, `agent_params`, `latency_config`, `tick_interval_ms`) | `{"run_id", "genome_hash", "status": "running", "symbol", "agent_total"}` | [api.py:97-125](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py#L97-L125) |
| `GET` | `/api/v1/experiments/{run_id}` | Path `run_id` | `{"run_id", "genome_hash", "tick", "total_ticks", "regime", "fundamental", "snapshot", "trade_count", "agents_count", "leaderboard"}` (404 if missing) | [api.py:155-171](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py#L155-L171) |
| `POST` | `/api/v1/experiments/{run_id}/shock` | `ShockInput` (`shock_type`, `magnitude`, `duration_ticks`) | `{"status": "shock_injected", "shock_type", "regime", "at_tick"}` | [api.py:174-185](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py#L174-L185) |
| `POST` | `/api/v1/experiments/{run_id}/counterfactual` | `CounterfactualInput` (`field`, `new_value`) | `{"cf_run_id", "parent_genome_hash", "cf_genome_hash", "changed_field", "confounds_controlled"}` | [api.py:188-217](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py#L188-L217) |
| `POST` | `/api/v1/experiments/monte_carlo` | `GenomeInput`, query `n_trials=30` | `MonteCarloRunner.run_suite(...)` dict | [api.py:220-230](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py#L220-L230) |
| `POST` | `/api/v1/benchmarks/run` | Query `orders=5000` | `DataStructureBenchmark.run_benchmark(...)` dict | [api.py:233-235](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py#L233-L235) |
| `GET` | `/api/v1/ml/dataset` | Query `run_id` | `LOBFeatureExtractor.extract_dataset(...)` dict | [api.py:238-243](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py#L238-L243) |
| `GET` | `/api/v1/experiments/{run_id}/causal_dag` | Path `run_id`, query `limit=50` | `{"run_id", "events_count", "dag_records"}` | [api.py:246-255](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py#L246-L255) |
| `GET` | `/api/v1/experiments/{run_id}/report` | Path `run_id` | Intended research report dict; **currently raises `NameError: name 'np' is not defined` at line 277** | [api.py:258-283](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py#L258-L283) |
| `GET` | `/api/v1/experiments/{run_id}/events.jsonl` | Path `run_id` | `PlainTextResponse` newline-delimited JSON of `sim.event_log` | [api.py:286-291](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py#L286-L291) |
| `MOUNT` | `/` | Static files | Serves `frontend/` (`html=True`) | [api.py:309-311](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py#L309-L311) |

### Middleware & CORS
- `CORSMiddleware` configured at [api.py:38-44](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py#L38-L44): `allow_origins=["*"]`, `allow_credentials=True`, `allow_methods=["*"]`, `allow_headers=["*"]`.
- Verified empirically with `TestClient`: `OPTIONS /api/health` with `Origin: null` and `Access-Control-Request-Headers: authorization, content-type` returns HTTP 200 with `access-control-allow-origin: null`, `access-control-allow-credentials: true`, and `access-control-allow-headers: authorization, content-type`. So `file://` origin with JWT `Authorization` headers works out of the box.

### Startup/Shutdown Hooks
- None exist today (`app` has no `lifespan`, `@app.on_event("startup")`, or shutdown handler).

### WebSocket Endpoint
- `WS /ws/{run_id}` ([api.py:294-305](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py#L294-L305)): accepts immediately, appends `websocket` to `SUBSCRIBERS[run_id]`, loops on `await websocket.receive_text()`. No authentication or handshake message protocol exists.
- Broadcast in `_drive_simulation` ([api.py:133-140](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/api.py#L133-L140)): emits a single message type `"tick"`:
  ```json
  {
    "type": "tick",
    "run_id": "...",
    "record": {...},
    "snapshot": {...},
    "leaderboard": [...],
    "regime": "..."
  }
  ```

---

## 2.2.b Simulation Construction, Execution, Time, and Units

Source: [backend/simulation.py](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/simulation.py), [backend/matching_engine.py](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/matching_engine.py)

- **Construction**: `Simulation(genome: ExperimentGenome)` ([simulation.py:75-92](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/simulation.py#L75-L92)) creates:
  - `self.master_rng = random.Random(genome.seed)`
  - `self.engine = MatchingEngine(symbols=[genome.symbol])` — **1 instrument per Simulation** (`BBX` by default). `MatchingEngine` itself supports `symbols: List[str]` (`self.books: Dict[str, OrderBook]`).
  - `self.risk_engine = RiskEngine()`
  - `_build_agents()` creates agents using per-agent MD5-derived sub-seeds.
  - `_seed_book()` submits 6 BUY and 6 SELL limit orders (`seed_sys`, qty `3.0`, step `0.04` around `initial_price`).
- **Execution**:
  - Sync batch: `sim.run(ticks)` loops `sim.step()`.
  - API async control plane: `_drive_simulation` runs an `asyncio.Task` calling `sim.step()` every `tick_interval_ms` ms (`await asyncio.sleep(...)`). There is **no pause/stop endpoint** in `api.py`.
- **Time representation**:
  - Discrete integer `self.tick` (`0, 1, ...`).
  - Wall-clock `time.time()` stored in `record["timestamp"]`, `Order.timestamp`, `Trade.timestamp`, and `Agent.fill_history`.
  - **Contradiction with README/prompt**: There is NO simulated nanosecond clock (`sim_ts_ns`) inside `Simulation` or `MatchingEngine`. Only `causal_dag[i]["latency_waterfall"]` computes synthetic microsecond (`*_us`) latency breakdowns.
- **Prices and quantities**:
  - Represented internally as Python `float`. Agents round prices to 2 decimal places (`0.01` tick increments, e.g. `round(mid + noise, 2)`), `OrderBook.mid_price()` / `spread()` round to 3 decimal places, and quantities are floats (`0.5` to `25.0`, e.g. `round(..., 2)`). Not integer paise or integer ticks.
- **Existing latent bugs observed (do not alter baseline behavior)**:
  - `simulation.py` `MonteCarloRunner.run_suite` ([simulation.py:336-349](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/simulation.py#L336-L349)) and `api.py:277` reference `np` without `import numpy as np`.
  - `MatchingEngine.recent_trades(symbol, n)` ([matching_engine.py:272-273](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/matching_engine.py#L272-L273)) ignores `symbol`.

---

## 2.2.c Trade, Quote, and Order Production & Least Invasive Hook

- `MatchingEngine.submit_order()` ([matching_engine.py:247-264](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/matching_engine.py#L247-L264)) calls `self.policy.match(order, book)`, which creates `Trade` objects via `self._make_trade()` and appends them to `self.trade_log`. Unfilled `LIMIT` remainders rest on `book.bids` / `book.asks`.
- `Simulation.step()` ([simulation.py:170-303](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/simulation.py#L170-L303)) orchestrates agent intents, risk validation, `engine.submit_order`, fill attribution (`agent.on_fill`, `counter_agent.on_fill`), `causal_dag` append, `event_log.append(record)`, and `self.tick += 1`.
- **Least invasive persistence observer hook**: Add an optional `observer` / `observers` callback list on `Simulation` (default empty / `None`), invoked at the end of `Simulation.step()` with `(self, record, tick_trades)` and in `Simulation.inject_shock()` with shock metadata. When no observer is registered (`BEARBULL_DB_ENABLED=false`), zero extra calls occur and `step()` runs identically.

---

## 2.2.d Agents, Registration, Funding, and PnL

Source: [backend/agents.py](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/agents.py)

- Base class `Agent` ([agents.py:41-112](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/agents.py#L41-L112)):
  - `agent_id` (`f"{archetype}_{i+1}"`), `archetype`, `cash = 100000.0`, `inventory = 0.0`, `realized_pnl = 0.0` (note: `on_fill` updates `cash` and `inventory`, not `realized_pnl`), `unrealized_pnl = (cash + inventory * current_mid) - 100000.0` computed in `update_pnl(current_mid)`.
- **11 archetypes in `ARCHETYPE_REGISTRY`** ([agents.py:448-460](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/agents.py#L448-L460)):
  1. `noise` (`NoiseTrader`)
  2. `market_maker` (`MarketMaker`)
  3. `momentum` (`MomentumTrader`)
  4. `mean_reversion` (`MeanReversionTrader`)
  5. `trend` (`TrendTrader`)
  6. `fundamental` (`FundamentalTrader`)
  7. `liquidity` (`LiquidityTrader`) — *Note: present in `ARCHETYPE_REGISTRY`, omitted from default `agent_counts` dict in `ExperimentGenome` and `GenomeInput`.*
  8. `arbitrageur` (`Arbitrageur`)
  9. `latency_sensitive` (`LatencySensitiveTrader`)
  10. `institutional` (`InstitutionalTrader`)
  11. `adversarial` (`AdversarialTrader`)
- **Leaderboard source**: `Simulation.get_agent_leaderboard()` ([simulation.py:314-315](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/simulation.py#L314-L315)) sorts `[a.to_dict() for a in self.agents]` by `unrealized_pnl` descending.

---

## 2.2.e Order Entry, Risk Validation, External Orders, and Fills

- `Order` dataclass ([matching_engine.py:31-43](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/matching_engine.py#L31-L43)): `order_id: int`, `agent_id: str`, `side: Side`, `order_type: OrderType`, `price: Optional[float]`, `quantity: float`, `timestamp: float`, `remaining: float`.
- `RiskEngine.validate_order(...)` ([risk_engine.py:50-127](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/risk_engine.py#L50-L127)): checks kill switch, `max_order_qty=100.0`, `max_notional=25000.0`, `max_position=1000.0`, `current_cash >= notional` for BUY, and `max_order_rate_per_sec=50` using `time.time()`.
  - *Note on determinism*: Because `RiskEngine` uses wall-clock `time.time()` for the 50 orders/sec rate limiter, in synchronous `sim.run()` (500 ticks in ~0.3s) agents hit the rate limit deterministically as long as no blocking I/O slows ticks past 1 second. This reinforces Rule 6 (non-blocking sink).
- **External submission**: `MatchingEngine.submit_order(symbol, agent_id, side, order_type, quantity, price)` and `cancel_order(symbol, order_id)` can already be called by external participants (as `BearBullMarketMakerEnv.step()` in [ml_training.py:111-120](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/ml_training.py#L111-L120) does). Fills are returned synchronously in `(order, trades)`.

---

## 2.2.f Genomes, Hashing, Templates, and Storage

- `ExperimentGenome.genome_hash()` ([simulation.py:54-56](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/simulation.py#L54-L56)) returns **16 hexadecimal characters** (`hexdigest()[:16]`), **not 64**.
- All runs (`RUNS`, `RUN_TASKS`, `SUBSCRIBERS`) are stored strictly in Python process memory.
- **Contradiction with README**: Experiment templates `EXP-001`..`EXP-005` exist only in `frontend/js/sim_engine.js:442-466`, not `EXP-001`..`EXP-012` / 15 templates in the backend.

---

## 2.2.g Frontend Structure & Contradictions with README

Sources: [frontend/index.html](file:///D:/EDI%20PRIJECT/bearbull/bearbull/frontend/index.html), [frontend/js/app.js](file:///D:/EDI%20PRIJECT/bearbull/bearbull/frontend/js/app.js), [frontend/js/sim_engine.js](file:///D:/EDI%20PRIJECT/bearbull/bearbull/frontend/js/sim_engine.js), [frontend/css/terminal.css](file:///D:/EDI%20PRIJECT/bearbull/bearbull/frontend/css/terminal.css)

- **Major contradiction with README**: The README claims 16 terminal screens, whereas `frontend/index.html` actually implements **7 views** (`view-home`, `view-live-market`, `view-agents`, `view-rl-studio`, `view-benchmarks`, `view-shocks`, `view-report`).
- **Script loading**: Classic `<script src="js/...">` tags (IIFE modules attaching to `window`), **not** ES modules. Compatible with `file://`.
- **Navigation & Command Palette**:
  - `.obys-menu-item`, `#featuresDropdownWrap`, `window.BearBullApp.switchView(viewId)` toggles `.active` on `.app-view` sections.
  - `#cmdModal` (`Ctrl+K` / `Cmd+K` toggles `.active`, `Escape` closes) filters a `commands` array in [app.js:318-328](file:///D:/EDI%20PRIJECT/bearbull/bearbull/frontend/js/app.js#L318-L328).
- **Backend URL & Status Badge**:
  - `API_URL = (window.location.protocol === 'file:') ? 'http://localhost:8000' : window.location.origin` ([app.js:16](file:///D:/EDI%20PRIJECT/bearbull/bearbull/frontend/js/app.js#L16)).
  - `tryConnectBackend()` fetches `${API_URL}/api/health` and tries to update `#backendBadge`, **but `#backendBadge` does not exist in `index.html`**.
  - **WebSocket**: `app.js` does NOT connect to `/ws/{run_id}`; live mode uses the embedded in-browser `window.SimEngine`.
- **Design Tokens** ([terminal.css:8-35](file:///D:/EDI%20PRIJECT/bearbull/bearbull/frontend/css/terminal.css#L8-L35)): `--bg-main: #222222`, `--bg-surface: #2c2c2c`, `--bg-surface-elevated: #383838`, `--acid-green: #25f284`, `--acid-red: #ff385c`, `--acid-cyan: #00e5ff`, `--acid-amber: #ffb700`, `--font-display: 'Syne'`, `--font-body: 'Space Grotesk'`, `--font-mono: 'JetBrains Mono'`.

---

## 2.2.h Existing Persistence, Dependencies, Deployment, and Tests

- **Persistence**: None (`data/` directory is empty).
- **Python**: Local Python `3.14.3`; `render.yaml` sets `PYTHON_VERSION: 3.11.8`.
- **Dependencies** ([backend/requirements.txt](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/requirements.txt)): `fastapi>=0.100.0`, `uvicorn[standard]>=0.22.0`, `pydantic>=2.0.0`, `numpy>=1.24.0`, `scipy>=1.10.0`, `websockets>=11.0`, `pytest>=7.0.0`, `aiofiles>=23.0.0`.
- **Render deployment** ([render.yaml](file:///D:/EDI%20PRIJECT/bearbull/bearbull/render.yaml)): `type: web`, `buildCommand: pip install -r backend/requirements.txt`, `startCommand: cd backend && uvicorn api:app --host 0.0.0.0 --port $PORT`.
- **Tests**: None exist currently.
- **Local MySQL**: MySQL 8.0 Windows service `MySQL80` is running (`C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe`); `docker` is not installed in PATH.

---

## 2.2.i Baseline Regression Snapshot

Saved in [backend/tests/baseline/baseline_snapshot.json](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/tests/baseline/baseline_snapshot.json):
- `ExperimentGenome(seed=42, ticks=500)` (`genome_hash = "b8e55ff3a96566d0"`):
  - `event_log` length: `500`
  - `trade_count`: `1550`
  - `agents_count`: `69`
  - `SHA-256` of `event_log` (excluding wall-clock `timestamp`): `cb717c25d297e3786a62d3a125e5aaa4c30280e1832dd08a523d88a6bd5288e2`
- WebSocket message types: `["tick"]`
- All existing GET routes and HTTP status codes recorded.

---

## Design Decisions Confirmed or Changed (Phase 0 Gate)

1. **`genome_hash` column width (Section 3.1)**: `ExperimentGenome.genome_hash()` produces a 16-char hex string rather than 64 chars. Change `simulation_runs.genome_hash` from `CHAR(64)` to `VARCHAR(64)` so both 16-char hashes and full 64-char SHA-256 hashes store cleanly.
2. **Simulated nanosecond timestamp `sim_ts_ns` (Section 3 & 6)**: `Simulation` uses discrete integer `tick` (`0, 1, ...`) and wall-clock `time.time()` rather than a nanosecond simulation clock. **ASSUMPTION**: Map `sim_ts_ns = tick * 1_000_000` (1 ms per tick) at the persistence boundary when writing `stock_price_history`, `trades`, `agent_pnl_snapshots`, and `market_events` from a `Simulation` run, preserving deterministic monotonicity per tick.
3. **Price/quantity representation & `RiskEngine` compatibility (Section 3 & 6)**: Engine uses Python `float` (2 decimal places for prices, e.g., `100.00`). Convert to `DECIMAL(14,4)` / `DECIMAL(18,4)` at the DB repository/sink boundary. Also `MatchingEngine` uses `Side.BUY`/`Side.SELL` (`"buy"`/`"sell"`) and `OrderType.LIMIT`/`OrderType.MARKET` (`"limit"`/`"market"`), whereas DB ENUMs are uppercase (`'BUY','SELL'`, `'MARKET','LIMIT'`); map explicitly at boundary.
4. **Engine instruments & Path A vs Path B (Section 6)**: `Simulation` models **1 symbol** (`genome.symbol`, default `BBX`). Therefore, `BBX` (or the active simulation's `symbol`) is seeded as `price_source = 'ENGINE'` (Path A), while the other 9 seeded Indian-market companies (`RELIANCE`, `TCS`, `INFY`, `HDFCBANK`, `ICICIBANK`, `BHARTIARTL`, `ITC`, `LT`, `SUNPHARMA` — or fictional equivalents) use `price_source = 'FEED'` (Path B) driven by `PriceFeedAdapter`.
5. **Existing `api.py` bugs left untouched (Ground Rule 1 & Section 10.1)**: `api.py:277` (`np.mean` NameError) and `simulation.py:336` (`np` NameError in MonteCarloRunner) are documented here and will NOT be altered unless strictly required, preserving exact baseline behavior.
6. **Agent archetypes & `liquidity` (Section 3.1 & 5)**: All 11 archetypes exist in `ARCHETYPE_REGISTRY` (`noise`, `market_maker`, `momentum`, `mean_reversion`, `trend`, `fundamental`, `liquidity`, `arbitrageur`, `latency_sensitive`, `institutional`, `adversarial`), so `agent_types` is seeded with these exact 11 keys.
7. **Concurrency model for `PersistenceSink` (Section 5)**: `api.py` uses FastAPI async event loop (`uvicorn`) while `Simulation.run()` can be called synchronously in Python/tests. Use a **thread-safe `queue.Queue` + daemon background writer thread** (`PersistenceSink`) so `sink.offer(event)` is non-blocking from both synchronous simulation loops and async FastAPI handlers.
8. **Frontend integration & missing `#backendBadge` (Section 8)**: `index.html` currently has 7 views (not 16) and is missing `#backendBadge` (referenced by `app.js:379`). Add `#backendBadge`, `#dbBadge`, user auth chip, and the new DB-backed views + command palette entries using classic `<script src="js/...">` tags (no ES modules) so `file://` standalone mode continues working unchanged.
9. **WebSocket auth & new message types (Section 7)**: Existing `/ws/{run_id}` has no auth and emits `"tick"`. Keep `/ws/{run_id}` unchanged; add an optional authenticated user WebSocket `/ws/user` (token via `?token=...` query string or initial `{"type":"auth","token":"..."}` message) emitting `order_update`, `wallet_update`, and `portfolio_update` without altering existing `/ws/{run_id}` behavior.
10. **Local MySQL test & dev environment (Section 5 & 10)**: `docker` is not installed in PATH, while native `MySQL80` is running. Provide `docker-compose.yml` per spec AND ensure `migrate.py`, `seed.py`, and `pytest` work cleanly against any MySQL 8.0+ instance configured via `.env` / environment variables (including local `MySQL80`).
11. **Python 3.14 compatibility (Section 5)**: Local environment runs Python 3.14.3 (`render.yaml` uses 3.11.8). Pin compatible pure-Python / well-supported packages (`PyMySQL`, `SQLAlchemy>=2.0`, `PyJWT`, `bcrypt` or `passlib`/`argon2-cffi`, `python-dotenv`, `cryptography`). **ASSUMPTION**: Use `PyMySQL` + `cryptography` (pure Python, works identically on Python 3.11 and 3.14 without C-compiler issues) and `PyJWT` + `passlib[bcrypt]` or `bcrypt` directly (verified on 3.14).
