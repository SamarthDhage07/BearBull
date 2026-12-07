# BearBull Data Dictionary

All tables use `InnoDB`, `utf8mb4_unicode_ci`, UTC `DATETIME(6)`, `DECIMAL(14,4)` for prices, and `DECIMAL(18,4)` for monetary/share quantities.

## 1. `app_config`
| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `config_key` | `VARCHAR(64)` | `PK, NOT NULL` | Configuration key (`SIGNUP_BONUS`, `CIRCUIT_BREAKER_PCT`, `MARKET_ORDER_SLIPPAGE_BUFFER`) |
| `config_value` | `VARCHAR(255)` | `NOT NULL` | String-encoded parameter value |
| `description` | `VARCHAR(255)` | `NULL` | Purpose of setting |
| `updated_at` | `DATETIME(6)` | `NOT NULL, DEFAULT CURRENT_TIMESTAMP(6)` | Last modification time |

## 2. `users`
| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `user_id` | `BIGINT UNSIGNED` | `PK, AUTO_INCREMENT` | Surrogate user ID |
| `username` | `VARCHAR(64)` | `UNIQUE, NOT NULL` | Login handle |
| `email` | `VARCHAR(255)` | `UNIQUE, NOT NULL` | Email address |
| `password_hash` | `VARCHAR(255)` | `NOT NULL` | Argon2id password hash (`AGENT_NO_LOGIN` for simulated agents) |
| `role` | `ENUM('TRADER','ADMIN','AGENT')` | `NOT NULL, DEFAULT 'TRADER'` | Access/leaderboard role |
| `is_active` | `TINYINT(1)` | `NOT NULL, DEFAULT 1` | Soft-delete flag (`0` = deactivated) |
| `created_at` | `DATETIME(6)` | `NOT NULL` | Creation timestamp (UTC) |
| `last_login_at` | `DATETIME(6)` | `NULL` | Most recent login timestamp (UTC) |

## 3. `wallets`
| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `wallet_id` | `BIGINT UNSIGNED` | `PK, AUTO_INCREMENT` | Surrogate wallet ID |
| `user_id` | `BIGINT UNSIGNED` | `UNIQUE, FK -> users.user_id` | Owner user |
| `balance` | `DECIMAL(18,4)` | `NOT NULL, CHECK >= 0` | Total cash balance (equals ledger sum) |
| `reserved_balance` | `DECIMAL(18,4)` | `NOT NULL, CHECK >= 0 AND <= balance` | Cash locked in open BUY orders |
| `currency` | `CHAR(3)` | `NOT NULL, DEFAULT 'INR'` | Currency code |
| `updated_at` | `DATETIME(6)` | `NOT NULL` | Last update timestamp |

## 4. `wallet_transactions`
| Column | Type | Constraints | Meaning |
|---|---|---|---|
| `wtx_id` | `BIGINT UNSIGNED` | `PK, AUTO_INCREMENT` | Ledger entry ID |
| `wallet_id` | `BIGINT UNSIGNED` | `FK -> wallets.wallet_id` | Target wallet |
| `txn_type` | `ENUM(...)` | `NOT NULL` | `DEPOSIT`, `WITHDRAWAL`, `BUY_DEBIT`, `SELL_CREDIT`, `FEE`, `DIVIDEND`, `RESERVE`, `RELEASE`, `ADJUSTMENT` |
| `amount` | `DECIMAL(18,4)` | `NOT NULL` | Signed cash delta (`0.0000` for `RESERVE`/`RELEASE` holds) |
| `balance_after` | `DECIMAL(18,4)` | `NOT NULL` | Wallet `balance` immediately after entry |
| `order_id` | `BIGINT UNSIGNED` | `NULL, FK -> orders.order_id` | Related order if applicable |
| `trade_id` | `BIGINT UNSIGNED` | `NULL, FK -> trades.trade_id` | Related trade if applicable |
| `description` | `VARCHAR(255)` | `NULL` | Human-readable audit note |
| `created_at` | `DATETIME(6)` | `NOT NULL` | Ledger timestamp (UTC) |

## 5. `sectors`, `companies`, `stocks`
- `sectors`: `sector_id (PK)`, `name (UNIQUE)`.
- `companies`: `company_id (PK)`, `name (UNIQUE)`, `sector_id (FK)`, `description (FULLTEXT)`, `listed_on (DATE)`, `is_listed (TINYINT(1))`.
- `stocks`: `stock_id (PK)`, `company_id (FK)`, `ticker (UNIQUE)`, `tick_size (CHECK > 0)`, `lot_size (CHECK >= 1)`, `total_shares`, `current_price`, `prev_close`, `day_open`, `day_high`, `day_low` (all `CHECK > 0`), `day_volume (CHECK >= 0)`, `price_source ENUM('ENGINE','FEED')`, `is_active`, `updated_at`.

## 6. `stock_price_history` & `dividends`
- `stock_price_history`: `price_id (PK)`, `stock_id (FK)`, `run_id (NULL, FK)`, `run_id_key (GENERATED COALESCE(run_id,0) STORED)`, `interval_type ENUM('TICK','1M','5M','1D')`, `bucket_start`, `sim_ts_ns`, `open`, `high`, `low`, `close` (`CHECK > 0`, `high >= low`), `volume (CHECK >= 0)`, `trade_count`.
- `dividends`: `dividend_id (PK)`, `stock_id (FK)`, `amount_per_share (CHECK > 0)`, `declared_on`, `paid_on`, `status ENUM('DECLARED','PAID')`.

## 7. `portfolios`, `holdings`, `orders`, `trades`
- `portfolios`: `portfolio_id (PK)`, `user_id (UNIQUE, FK)`, `created_at`.
- `holdings`: `holding_id (PK)`, `portfolio_id (FK)`, `stock_id (FK)`, `quantity (CHECK >= 0)`, `reserved_quantity (CHECK >= 0 AND <= quantity)`, `avg_buy_price (CHECK >= 0)`, `realized_pnl`, `updated_at`. Unique `(portfolio_id, stock_id)`.
- `orders`: `order_id (PK)`, `user_id (FK)`, `stock_id (FK)`, `run_id (NULL, FK)`, `engine_order_id`, `side ENUM('BUY','SELL')`, `order_type ENUM('MARKET','LIMIT')`, `time_in_force ENUM('DAY','GTC','IOC')`, `quantity (CHECK > 0)`, `limit_price (CHECK required > 0 for LIMIT)`, `filled_quantity (CHECK 0..quantity)`, `avg_fill_price`, `status ENUM('PENDING','PARTIAL','FILLED','CANCELLED','REJECTED')`, `reject_reason`, `reserved_amount (CHECK >= 0)`, `created_at`, `updated_at`.
- `trades`: `trade_id (PK)`, `stock_id (FK)`, `run_id (NULL, FK)`, `buy_order_id (NULL, FK)`, `sell_order_id (NULL, FK)`, `buyer_user_id (NULL, FK)`, `seller_user_id (NULL, FK)`, `price (CHECK > 0)`, `quantity (CHECK > 0)`, `executed_at`, `sim_ts_ns`, `CHECK (buy_order_id IS NOT NULL OR sell_order_id IS NOT NULL)`.

## 8. `simulation_runs`, `agent_types`, `agents`, `agent_pnl_snapshots`, `market_events`, `portfolio_snapshots`, `audit_log`
- `simulation_runs`: `run_id (PK)`, `external_run_id (UNIQUE)`, `experiment_code`, `genome_hash (VARCHAR(64))`, `seed`, `config_json (JSON)`, `status ENUM('RUNNING','COMPLETED','ABORTED')`, `started_at`, `ended_at`, `ticks_processed`.
- `agent_types`: `agent_type_id (PK)`, `name (UNIQUE)` (11 archetypes), `description`.
- `agents`: `agent_id (PK)`, `user_id (UNIQUE, FK)`, `agent_type_id (FK)`, `display_name`, `run_id (NULL, FK)`.
- `agent_pnl_snapshots`: `snapshot_id (PK)`, `run_id (FK ON DELETE CASCADE)`, `agent_id (FK)`, `sim_ts_ns`, `cash`, `inventory`, `equity`, `realized_pnl`, `unrealized_pnl`, `created_at`.
- `market_events`: `event_id (PK)`, `run_id (NULL, FK)`, `stock_id (NULL, FK)`, `event_type ENUM('FLASH_CRASH','LIQUIDITY_CRISIS','VOL_SPIKE','NEWS_JUMP','CIRCUIT_BREAKER','HALT')`, `magnitude`, `details`, `sim_ts_ns`, `created_at`.
- `portfolio_snapshots`: `snapshot_id (PK)`, `portfolio_id (FK ON DELETE CASCADE)`, `snapshot_date`, `cash_value`, `holdings_value`, `total_value`, unique `(portfolio_id, snapshot_date)`.
- `audit_log`: `audit_id (PK)`, `table_name`, `record_id`, `action ENUM('INSERT','UPDATE','DELETE')`, `old_json (JSON)`, `new_json (JSON)`, `changed_at`.
