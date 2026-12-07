# BearBull Indexing Plan, EXPLAIN Verification & Throughput Benchmark

## 1. Index Inventory & Query Justification

| Table | Index Name | Columns | Query Pattern Served |
|---|---|---|---|
| `stock_price_history` | `uq_sph_bucket` (UNIQUE) | `(stock_id, interval_type, bucket_start, run_id_key)` | Deduplicates `TICK`/`1M`/`5M`/`1D` candle upserts (`run_id_key = COALESCE(run_id, 0)`) and serves chart range scans |
| `stock_price_history` | `idx_sph_stock_interval_bucket` | `(stock_id, interval_type, bucket_start)` | Covers cross-run chart range scans without `run_id` filter |
| `orders` | `idx_orders_book_depth` | `(stock_id, status, side, limit_price, created_at)` | `v_order_book_depth` price-level aggregation and Path B limit matching |
| `orders` | `idx_orders_user_created` | `(user_id, created_at DESC)` | "My Orders" paginated history ordered newest-first without filesort |
| `orders` | `idx_orders_status_tif` | `(status, time_in_force)` | `sp_end_of_day` cursor sweep for open `DAY` orders |
| `orders` | `uq_orders_engine_run` (UNIQUE) | `(engine_order_id, run_id)` | Idempotent mapping of Path A engine orders to DB orders |
| `trades` | `idx_trades_stock_executed` | `(stock_id, executed_at DESC)` | Recent trade tape per symbol (`/api/trades/recent`) |
| `trades` | `idx_trades_buyer_executed` | `(buyer_user_id, executed_at)` | `v_transaction_history` buyer branch |
| `trades` | `idx_trades_seller_executed` | `(seller_user_id, executed_at)` | `v_transaction_history` seller branch |
| `wallet_transactions` | `idx_wtx_wallet_created` | `(wallet_id, created_at DESC)` | `v_wallet_statement` paginated ledger |
| `holdings` | `uq_holdings_portfolio_stock` (UNIQUE) | `(portfolio_id, stock_id)` | O(1) position lookup during order reservation & settlement |
| `holdings` | `idx_holdings_stock` | `(stock_id)` | `sp_pay_dividend` cursor scan across all shareholders of a stock |
| `companies` | `idx_companies_sector` | `(sector_id)` | Sector joins for `v_sector_performance` and `v_market_overview` |
| `companies` | `ft_companies_search` (FULLTEXT) | `(name, description)` | Natural-language company search (`/api/market/search?q=`) |
| `stocks` | `uq_stocks_ticker` (UNIQUE) | `(ticker)` | Instant symbol-to-`stock_id` lookup for Path A & Path B |
| `agent_pnl_snapshots` | `idx_agent_pnl_run_agent_ts` | `(run_id, agent_id, sim_ts_ns)` | Agent leaderboard latest-snapshot subquery & equity trajectories |
| `market_events` | `idx_market_events_stock_created` | `(stock_id, created_at DESC)` | Per-stock shock & circuit-breaker timeline |
| `audit_log` | `idx_audit_log_table_record` | `(table_name, record_id, changed_at DESC)` | Forensic entity audit trail |

---

## 2. Observed MySQL 8.0 `EXPLAIN` Output (Before vs. After Indexing)

Executed directly against `bearbull_test` (MySQL 8.0) after `seed_all()`:

### Query 1 — Order Book Depth (`orders`)
```sql
EXPLAIN SELECT limit_price, SUM(quantity - filled_quantity)
FROM orders
WHERE stock_id = 1 AND status IN ('PENDING','PARTIAL') AND order_type = 'LIMIT' AND side = 'BUY'
GROUP BY limit_price;
```
- **Result**: `type = range`, `key = idx_orders_book_depth`, `key_len = 10`, `rows = 2`, `Extra = Using index condition; Using where; Using temporary`.

### Query 2 — Price History Range Scan (`stock_price_history`)
```sql
EXPLAIN SELECT bucket_start, open, high, low, close, volume
FROM stock_price_history
WHERE stock_id = 1 AND interval_type = '1D' AND bucket_start >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 90 DAY)
ORDER BY bucket_start ASC;
```
- **Before (`IGNORE INDEX`)**: `type = ALL`, `key = NULL`, `rows = 3020`, `filtered = 0.69`, `Extra = Using where` (full table scan).
- **After (with composite index)**: `type = range`, `key = uq_sph_bucket`, `key_len = 17`, `rows = 66`, `filtered = 100.0`, `Extra = Using index condition`.

### Query 3 — My Orders History (`orders`)
```sql
EXPLAIN SELECT * FROM orders WHERE user_id = 1 ORDER BY created_at DESC LIMIT 20;
```
- **Before (`IGNORE INDEX`)**: `type = ALL`, `key = NULL`, `rows = 18`, `filtered = 16.67`, `Extra = Using where; Using filesort`.
- **After (`idx_orders_user_created`)**: `type = ref`, `key = idx_orders_user_created`, `key_len = 8`, `ref = const`, `rows = 1`, `filtered = 100.0`, `Extra = NULL` (filesort eliminated).

### Query 4 — Live Trade Tape (`trades`)
```sql
EXPLAIN SELECT * FROM trades WHERE stock_id = 1 ORDER BY executed_at DESC LIMIT 50;
```
- **Result**: `type = ref`, `key = idx_trades_stock_executed`, `key_len = 8`, `ref = const`, `rows = 6`, `filtered = 100.0`, `Extra = NULL`.

### Query 5 — Fulltext Company Search (`companies`)
```sql
EXPLAIN SELECT company_id, name
FROM companies
WHERE MATCH(name, description) AGAINST('Tata' IN NATURAL LANGUAGE MODE);
```
- **Result**: `type = fulltext`, `key = ft_companies_search`, `ref = const`, `rows = 1`, `filtered = 100.0`, `Extra = Using where; Ft_hints: sorted`.

### Query 6 — Wallet Statement (`wallet_transactions`)
```sql
EXPLAIN SELECT * FROM wallet_transactions WHERE wallet_id = 1 ORDER BY created_at DESC LIMIT 20;
```
- **Result**: `type = ref`, `key = idx_wtx_wallet_created`, `key_len = 8`, `ref = const`, `rows = 1`, `filtered = 100.0`, `Extra = NULL`.

---

## 3. Simulation Throughput Benchmark (Section 10.8)

Measured on `ExperimentGenome(seed=42, ticks=500)` on the local Windows Python 3.14 + MySQL 8.0 environment:
- **Baseline (DB sink disabled)**: `0.4950 s` (`1010.1 ticks/s`)
- **With `PersistenceSink` enabled** (74 agents, periodic snapshots + tick candles queued to background thread): `0.5113 s` (`977.9 ticks/s`)
- **Overhead**: `+3.29%` (well within the `<= 10%` target).
