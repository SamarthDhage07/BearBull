# BearBull Relational DBMS Integration Report

## 1. Executive Summary
BearBull combines a deterministic discrete-event electronic exchange simulator with a normalized MySQL 8.0+ relational database layer. Human traders authenticate via JWT + Argon2id, manage virtual INR wallets backed by an append-only ledger, place `MARKET` and `LIMIT` orders routed either to the live `MatchingEngine` (Path A, `BBX`) or to a seeded stochastic `PriceFeedAdapter` (Path B, 9 Indian equities), and monitor P&L, sector allocation, leaderboards, and corporate dividends. Simulated agents remain non-blocking and deterministic via a bounded `PersistenceSink` queue.

---

## 2. Schema, Constraints & Normalization
- **20 core domain tables** (+ `schema_migrations`) in `InnoDB`, `utf8mb4_unicode_ci`, strict SQL mode (`STRICT_TRANS_TABLES`).
- **3NF / BCNF design** (see [NORMALIZATION.md](file:///D:/EDI%20PRIJECT/bearbull/bearbull/docs/NORMALIZATION.md)) and full Entity-Relationship model ([ER_DIAGRAM.md](file:///D:/EDI%20PRIJECT/bearbull/bearbull/docs/ER_DIAGRAM.md)).
- **Integrity constraints** ([002_constraints_indexes.sql](file:///D:/EDI%20PRIJECT/bearbull/bearbull/backend/db/sql/002_constraints_indexes.sql)):
  - Named foreign keys `fk_<child>_<parent>` with `ON DELETE RESTRICT` by default (`CASCADE` only on pure child snapshot tables `portfolio_snapshots`, `agent_pnl_snapshots`).
  - Named `CHECK` constraints `chk_<table>_<rule>` preventing negative wallet balances, over-reservation (`reserved_balance <= balance`, `reserved_quantity <= quantity`), invalid `LIMIT` prices, non-positive trade prices/quantities, and orphan trades.

---

## 3. Stored SQL Objects (`backend/db/sql/`)

### 3.1 Stored Functions (`003_functions.sql`)
- `fn_available_balance(user_id)` — `balance - reserved_balance`
- `fn_portfolio_value(user_id)` — wallet cash + mark-to-market equity value
- `fn_unrealized_pnl(user_id, stock_id)` — `(current_price - avg_buy_price) * quantity`
- `fn_new_avg_price(old_qty, old_avg, buy_qty, buy_price)` — deterministic weighted-average buy cost
- `fn_day_change_pct(stock_id)` — daily % return vs `prev_close`
- `fn_sma(stock_id, n_periods, interval_type)` — simple moving average over last *N* candles
- `fn_order_notional(qty, price)` — deterministic notional calculator

### 3.2 Views (`004_views.sql`)
- `v_wallet_statement` — ledger with `SUM() OVER (...)` running balance
- `v_market_overview` — stocks joined with companies & sectors plus correlated 52-week high/low subqueries
- `v_top_movers` — `RANK()` gainers & losers
- `v_sector_performance` — `GROUP BY ... HAVING` sector aggregates
- `v_order_book_depth` — aggregated open `LIMIT` depth by price level
- `v_portfolio_holdings` & `v_user_portfolio_summary` — unrealized/realized P&L & total equity
- `v_transaction_history` — `UNION ALL` of user buys & sells with window running cash flow
- `v_leaderboard_users` & `v_leaderboard_agents` — ranked trader & simulation agent leaderboards

### 3.3 Stored Procedures (`005_procedures.sql`)
Every transactional procedure uses `DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;`, `SIGNAL SQLSTATE '45000'` for domain errors, and consistent lock ordering (`wallets` -> `holdings` -> `orders`) via `SELECT ... FOR UPDATE`:
- `sp_register_user`, `sp_wallet_deposit`, `sp_wallet_withdraw`
- `sp_place_order`, `sp_cancel_order`, `sp_reject_order`
- `sp_execute_trade`, `sp_execute_market_fill`
- `sp_record_price_tick`, `sp_upsert_candle`
- `sp_portfolio_report`, `sp_stock_analytics` (CTEs + `LAG`, `AVG OVER`, `STDDEV_SAMP OVER` rolling volatility)
- `sp_declare_dividend`, `sp_pay_dividend`, `sp_end_of_day`, `sp_refresh_agent_leaderboard`

### 3.4 Triggers (`006_triggers.sql`)
- `trg_users_after_insert`: provisions `wallets` (with `SIGNUP_BONUS` + initial `DEPOSIT` ledger row for non-agent users) and `portfolios`.
- `trg_users_before_delete`: blocks hard-deletes for users with order/trade/ledger history.
- `trg_wallets_before_update` & `trg_wallets_after_update`: defense-in-depth invariant checks + `audit_log`.
- `trg_orders_before_insert` & `trg_orders_after_update`: validates active stock, `lot_size` multiples, `tick_size` alignment, and zero-reservation-leak on terminal transitions + `audit_log`.
- `trg_trades_after_insert`: updates `stocks` quotes/volume and upserts `1M`/`1D` candles.
- `trg_stocks_after_update`: flags >=10% moves vs `prev_close` into `market_events` (`CIRCUIT_BREAKER`) without blocking Shock Simulator crashes.
- `trg_holdings_before_update`, `trg_holdings_after_update`, `trg_dividends_after_update`: negative-share defense and `audit_log` entries.

### 3.5 Cursors & Justification (Section 4.5)
1. **`sp_pay_dividend` (`cur_holders`)**: Iterates row-by-row over shareholders of a stock (`holdings JOIN portfolios JOIN wallets`) to lock each wallet in deterministic `wallet_id` order, compute per-holder payout, credit `wallets.balance`, insert a `DIVIDEND` ledger row referencing the exact post-update `balance_after`, and write an individual `audit_log` entry. *When set-based SQL is preferable*: if only bulk-updating `wallets.balance` without per-row `balance_after` ledger snapshots or sequential row-locking order, a multi-table `UPDATE` + `INSERT ... SELECT` would execute in one pass.
2. **`sp_end_of_day` (`cur_day_orders`, `cur_portfolios`)**:
   - `cur_day_orders` expires open `DAY` orders while releasing either `wallets.reserved_balance` + inserting a `RELEASE` ledger entry (`BUY`) or `holdings.reserved_quantity` (`SELL`) conditionally per order side with `FOR UPDATE` locking.
   - `cur_portfolios` evaluates `fn_portfolio_value(user_id)` across all non-agent portfolios and upserts `portfolio_snapshots`. *When set-based SQL is preferable*: `cur_portfolios` could alternatively be expressed as a single `INSERT ... SELECT ... FROM v_user_portfolio_summary ON DUPLICATE KEY UPDATE` set-based statement for large user counts.
3. **`sp_refresh_agent_leaderboard` (`cur_agents`)**: Walks each agent in a `simulation_runs` batch in descending equity order to record a synchronized final snapshot timestamp for leaderboard ranking. *When set-based SQL is preferable*: a single `INSERT INTO agent_pnl_snapshots SELECT ...` set-based statement is faster when no per-agent conditional logic is required.

---

## 4. Verification Summary
- **28 automated pytest tests** pass against MySQL 8.0 (`bearbull_test`), covering baseline regression (`event_log` SHA-256 `cb717c25d297e3786a62d3a125e5aaa4c30280e1832dd08a523d88a6bd5288e2`), DB-disabled & DB-down resilience, schema/constraint rejection, auth/JWT/rate limiting, wallet ledger reconciliation, hand-computed P&L, concurrent double-spend/oversell prevention, Path A HumanProxy engine execution, dividends & EOD cursors, all 14 showcase queries in `008_demo_queries.sql`, EXPLAIN index usage, SQL injection resistance, and frontend standalone compatibility.
- **Indexing & Throughput** ([INDEXING.md](file:///D:/EDI%20PRIJECT/bearbull/bearbull/docs/INDEXING.md)): `EXPLAIN` confirms index scans (`range`, `ref`, `fulltext`) across all core queries; 500-tick simulation overhead with `PersistenceSink` enabled is `+3.29%`.
