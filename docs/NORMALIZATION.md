# BearBull Database Normalization & Controlled Denormalization

## 1. Worked Normalization Example: `TradeRecord` (UNF -> 1NF -> 2NF -> 3NF)

Suppose an initial flat spreadsheet/log table `TradeRecord` captured every trade with all surrounding context:

`TradeRecord(trade_id, executed_at, buyer_username, buyer_email, buyer_wallet_bal, seller_username, seller_email, ticker, company_name, sector_name, order_ids_csv, price, quantity, notional)`

### Step 1: Unnormalized Form (UNF) -> First Normal Form (1NF)
- **Violations in UNF**: `order_ids_csv` is multi-valued (containing both `buy_order_id` and `sell_order_id`), and repeating buyer/seller attributes appear on the same row.
- **1NF Transformation**: Eliminate repeating/multi-valued attributes so every column is atomic: split `order_ids_csv` into atomic `buy_order_id` and `sell_order_id`, and give every row an atomic primary key `trade_id`.

### Step 2: 1NF -> Second Normal Form (2NF)
- **Partial Dependency Check**: Consider the composite relation `(order_id, stock_id, buyer_id, ticker, company_name, sector_name)` or `(portfolio_id, stock_id, ticker, company_name, quantity, avg_buy_price)`.
  - `ticker`, `company_name`, and `sector_name` depend *only* on `stock_id` (not on `(portfolio_id, stock_id)`).
  - `buyer_username` and `buyer_email` depend *only* on `buyer_user_id`.
- **2NF Transformation**: Extract entity tables so non-key attributes depend on the *entire* primary key:
  - `users(user_id, username, email, ...)`
  - `stocks(stock_id, company_id, ticker, ...)`
  - `holdings(holding_id, portfolio_id, stock_id, quantity, reserved_quantity, avg_buy_price, realized_pnl)`

### Step 3: 2NF -> Third Normal Form (3NF) & BCNF
- **Transitive Dependency Check**: In `stocks(stock_id, ticker, company_id, company_name, sector_id, sector_name)`:
  - `stock_id -> company_id -> company_name, sector_id -> sector_name` (transitive dependency via non-key attributes `company_id` and `sector_id`).
  - Similarly, `notional = price * quantity` in `TradeRecord` is transitively/computationally derived.
- **3NF/BCNF Transformation**:
  - Split `sectors(sector_id PK, name UNIQUE)`
  - Split `companies(company_id PK, name UNIQUE, sector_id FK, description, listed_on, is_listed)`
  - Keep `stocks(stock_id PK, company_id FK, ticker UNIQUE, ...)`
  - Drop derived `notional` from `trades`; compute `ROUND(price * quantity, 4)` in views (`v_transaction_history`).
  - In every table, every non-trivial functional dependency `X -> Y` has `X` as a superkey (satisfying **BCNF**).

---

## 2. Functional Dependencies per Table

| Table | Candidate Keys | Non-Trivial Functional Dependencies | Normal Form |
|---|---|---|---|
| `users` | `user_id`, `username`, `email` | `user_id -> username, email, password_hash, role, is_active, created_at, last_login_at` | BCNF |
| `wallets` | `wallet_id`, `user_id` | `wallet_id <-> user_id -> balance, reserved_balance, currency, updated_at` | BCNF |
| `wallet_transactions` | `wtx_id` | `wtx_id -> wallet_id, txn_type, amount, balance_after, order_id, trade_id, description, created_at` | BCNF |
| `sectors` | `sector_id`, `name` | `sector_id <-> name` | BCNF |
| `companies` | `company_id`, `name` | `company_id <-> name -> sector_id, description, listed_on, is_listed` | BCNF |
| `stocks` | `stock_id`, `ticker` | `stock_id <-> ticker -> company_id, tick_size, lot_size, total_shares, current_price, prev_close, day_*, price_source, is_active` | BCNF |
| `stock_price_history` | `price_id`, `(stock_id, interval_type, bucket_start, run_id_key)` | `price_id -> stock_id, run_id, interval_type, bucket_start, sim_ts_ns, open, high, low, close, volume, trade_count` | BCNF |
| `dividends` | `dividend_id` | `dividend_id -> stock_id, amount_per_share, declared_on, paid_on, status` | BCNF |
| `portfolios` | `portfolio_id`, `user_id` | `portfolio_id <-> user_id -> created_at` | BCNF |
| `holdings` | `holding_id`, `(portfolio_id, stock_id)` | `holding_id <-> (portfolio_id, stock_id) -> quantity, reserved_quantity, avg_buy_price, realized_pnl, updated_at` | BCNF |
| `orders` | `order_id`, `(engine_order_id, run_id)` | `order_id -> user_id, stock_id, run_id, engine_order_id, side, order_type, time_in_force, quantity, limit_price, filled_quantity, avg_fill_price, status, reject_reason, reserved_amount` | BCNF |
| `trades` | `trade_id` | `trade_id -> stock_id, run_id, buy_order_id, sell_order_id, buyer_user_id, seller_user_id, price, quantity, executed_at, sim_ts_ns` | BCNF (with documented nullable FKs; `buyer_user_id`/`seller_user_id` stored so Path B/agent-vs-human views avoid double-joining nullable orders) |
| `simulation_runs` | `run_id`, `external_run_id` | `run_id -> external_run_id, experiment_code, genome_hash, seed, config_json, status, started_at, ended_at, ticks_processed` | BCNF |
| `agent_types` | `agent_type_id`, `name` | `agent_type_id <-> name -> description` | BCNF |
| `agents` | `agent_id`, `user_id` | `agent_id <-> user_id -> agent_type_id, display_name, run_id` | BCNF |
| `agent_pnl_snapshots` | `snapshot_id` | `snapshot_id -> run_id, agent_id, sim_ts_ns, cash, inventory, equity, realized_pnl, unrealized_pnl, created_at` | BCNF |
| `market_events` | `event_id` | `event_id -> run_id, stock_id, event_type, magnitude, details, sim_ts_ns, created_at` | BCNF |
| `portfolio_snapshots` | `snapshot_id`, `(portfolio_id, snapshot_date)` | `snapshot_id <-> (portfolio_id, snapshot_date) -> cash_value, holdings_value, total_value` | BCNF |
| `audit_log` | `audit_id` | `audit_id -> table_name, record_id, action, old_json, new_json, changed_at` | BCNF |

---

## 3. Controlled Denormalizations & Consistency Guarantees

The following derived summary columns are deliberately materialized for $O(1)$ trading hot-path reads and concurrency locking, rather than recomputing across unbounded history tables on every request:

1. **`stocks.current_price`, `day_open`, `day_high`, `day_low`, `day_volume`**
   - *Derived from*: Latest tick/trade in `trades` or `stock_price_history`.
   - *Maintained by*: `trg_trades_after_insert` and `sp_record_price_tick` (updated atomically on every trade/tick), and rolled daily by `sp_end_of_day`.
2. **`holdings.avg_buy_price` and `holdings.realized_pnl`**
   - *Derived from*: Historical sequence of executed `BUY` and `SELL` trades for `(portfolio_id, stock_id)`.
   - *Maintained by*: `sp_execute_trade` (weighted-average cost via `fn_new_avg_price` on buys; realized P&L delta on sells) under `SELECT ... FOR UPDATE` row locks, protected by `trg_holdings_before_update`.
3. **`wallets.balance` (and `wallets.reserved_balance`)**
   - *Derived from*: `SUM(wallet_transactions.amount)` where cash-moving transactions (`DEPOSIT`, `SELL_CREDIT`, `DIVIDEND`, `WITHDRAWAL`, `BUY_DEBIT`) carry signed deltas and hold events (`RESERVE`, `RELEASE`) record `amount = 0.0000`.
   - *Maintained by*: `sp_wallet_deposit`, `sp_wallet_withdraw`, `sp_place_order`, `sp_cancel_order`, `sp_reject_order`, `sp_execute_trade`, `sp_pay_dividend`, and `sp_end_of_day`, enforced by `chk_wallets_*` + `trg_wallets_before_update` and verified by automated ledger-reconciliation tests.
4. **`orders.filled_quantity` and `orders.avg_fill_price`**
   - *Derived from*: `SUM(trades.quantity)` and volume-weighted average price across all trades referencing `buy_order_id` or `sell_order_id`.
   - *Maintained by*: `sp_execute_trade` under `SELECT ... FOR UPDATE`, guarded by `chk_orders_filled_bounds` and `trg_orders_after_update`.
