# BearBull Entity-Relationship Diagram

## Mermaid ER Diagram

```mermaid
erDiagram
    USERS ||--|| WALLETS : "owns"
    USERS ||--|| PORTFOLIOS : "owns"
    USERS ||--o{ ORDERS : "places"
    USERS ||--o{ TRADES : "buys_or_sells"
    USERS ||--o| AGENTS : "represents"

    WALLETS ||--o{ WALLET_TRANSACTIONS : "records"
    ORDERS ||--o{ WALLET_TRANSACTIONS : "reserves_or_settles"
    TRADES ||--o{ WALLET_TRANSACTIONS : "credits_or_debits"

    SECTORS ||--o{ COMPANIES : "categorizes"
    COMPANIES ||--o{ STOCKS : "issues"
    STOCKS ||--o{ STOCK_PRICE_HISTORY : "has_candles"
    STOCKS ||--o{ DIVIDENDS : "declares"
    STOCKS ||--o{ HOLDINGS : "held_in"
    STOCKS ||--o{ ORDERS : "traded_for"
    STOCKS ||--o{ TRADES : "settled_for"
    STOCKS ||--o{ MARKET_EVENTS : "experiences"

    PORTFOLIOS ||--o{ HOLDINGS : "contains"
    PORTFOLIOS ||--o{ PORTFOLIO_SNAPSHOTS : "snapshots"

    ORDERS ||--o{ TRADES : "matches_buy_or_sell"

    SIMULATION_RUNS ||--o{ ORDERS : "scopes"
    SIMULATION_RUNS ||--o{ TRADES : "scopes"
    SIMULATION_RUNS ||--o{ STOCK_PRICE_HISTORY : "produces"
    SIMULATION_RUNS ||--o{ AGENTS : "instantiates"
    SIMULATION_RUNS ||--o{ AGENT_PNL_SNAPSHOTS : "logs"
    SIMULATION_RUNS ||--o{ MARKET_EVENTS : "triggers"

    AGENT_TYPES ||--o{ AGENTS : "classifies"
    AGENTS ||--o{ AGENT_PNL_SNAPSHOTS : "tracks_pnl"

    USERS {
        bigint user_id PK
        varchar username UK
        varchar email UK
        varchar password_hash
        enum role
        tinyint is_active
        datetime created_at
        datetime last_login_at
    }
    WALLETS {
        bigint wallet_id PK
        bigint user_id UK,FK
        decimal balance
        decimal reserved_balance
        char currency
        datetime updated_at
    }
    WALLET_TRANSACTIONS {
        bigint wtx_id PK
        bigint wallet_id FK
        enum txn_type
        decimal amount
        decimal balance_after
        bigint order_id FK
        bigint trade_id FK
        varchar description
        datetime created_at
    }
    SECTORS {
        bigint sector_id PK
        varchar name UK
    }
    COMPANIES {
        bigint company_id PK
        varchar name UK
        bigint sector_id FK
        text description
        date listed_on
        tinyint is_listed
    }
    STOCKS {
        bigint stock_id PK
        bigint company_id FK
        varchar ticker UK
        decimal tick_size
        int lot_size
        bigint total_shares
        decimal current_price
        decimal prev_close
        decimal day_open
        decimal day_high
        decimal day_low
        decimal day_volume
        enum price_source
        tinyint is_active
        datetime updated_at
    }
    STOCK_PRICE_HISTORY {
        bigint price_id PK
        bigint stock_id FK
        bigint run_id FK
        bigint run_id_key
        enum interval_type
        datetime bucket_start
        bigint sim_ts_ns
        decimal open
        decimal high
        decimal low
        decimal close
        decimal volume
        int trade_count
    }
    DIVIDENDS {
        bigint dividend_id PK
        bigint stock_id FK
        decimal amount_per_share
        date declared_on
        date paid_on
        enum status
    }
    PORTFOLIOS {
        bigint portfolio_id PK
        bigint user_id UK,FK
        datetime created_at
    }
    HOLDINGS {
        bigint holding_id PK
        bigint portfolio_id FK
        bigint stock_id FK
        decimal quantity
        decimal reserved_quantity
        decimal avg_buy_price
        decimal realized_pnl
        datetime updated_at
    }
    ORDERS {
        bigint order_id PK
        bigint user_id FK
        bigint stock_id FK
        bigint run_id FK
        bigint engine_order_id
        enum side
        enum order_type
        enum time_in_force
        decimal quantity
        decimal limit_price
        decimal filled_quantity
        decimal avg_fill_price
        enum status
        varchar reject_reason
        decimal reserved_amount
        datetime created_at
        datetime updated_at
    }
    TRADES {
        bigint trade_id PK
        bigint stock_id FK
        bigint run_id FK
        bigint buy_order_id FK
        bigint sell_order_id FK
        bigint buyer_user_id FK
        bigint seller_user_id FK
        decimal price
        decimal quantity
        datetime executed_at
        bigint sim_ts_ns
    }
    SIMULATION_RUNS {
        bigint run_id PK
        varchar external_run_id UK
        varchar experiment_code
        varchar genome_hash
        bigint seed
        json config_json
        enum status
        datetime started_at
        datetime ended_at
        int ticks_processed
    }
    AGENT_TYPES {
        bigint agent_type_id PK
        varchar name UK
        varchar description
    }
    AGENTS {
        bigint agent_id PK
        bigint user_id UK,FK
        bigint agent_type_id FK
        varchar display_name
        bigint run_id FK
    }
    AGENT_PNL_SNAPSHOTS {
        bigint snapshot_id PK
        bigint run_id FK
        bigint agent_id FK
        bigint sim_ts_ns
        decimal cash
        decimal inventory
        decimal equity
        decimal realized_pnl
        decimal unrealized_pnl
        datetime created_at
    }
    MARKET_EVENTS {
        bigint event_id PK
        bigint run_id FK
        bigint stock_id FK
        enum event_type
        decimal magnitude
        varchar details
        bigint sim_ts_ns
        datetime created_at
    }
    PORTFOLIO_SNAPSHOTS {
        bigint snapshot_id PK
        bigint portfolio_id FK
        date snapshot_date
        decimal cash_value
        decimal holdings_value
        decimal total_value
    }
    AUDIT_LOG {
        bigint audit_id PK
        varchar table_name
        bigint record_id
        enum action
        json old_json
        json new_json
        datetime changed_at
    }
    APP_CONFIG {
        varchar config_key PK
        varchar config_value
        varchar description
        datetime updated_at
    }
```

## Relationship Descriptions

- **`users` 1:1 `wallets`** (`fk_wallets_users`, `ON DELETE RESTRICT`): Every registered user (`TRADER`, `ADMIN`, `AGENT`) has exactly one wallet provisioned automatically by `trg_users_after_insert`.
- **`users` 1:1 `portfolios`** (`fk_portfolios_users`, `ON DELETE RESTRICT`): Every user owns one portfolio provisioned by `trg_users_after_insert`.
- **`wallets` 1:N `wallet_transactions`** (`fk_wallet_transactions_wallets`, `ON DELETE RESTRICT`): Append-only cash ledger; optional FKs link entries to `orders` and `trades`.
- **`sectors` 1:N `companies` 1:N `stocks`**: Each sector groups listed companies; each company issues one or more equity tickers (`stocks`).
- **`stocks` 1:N `stock_price_history`** (`fk_stock_price_history_stocks`): Stores `TICK`, `1M`, `5M`, and `1D` OHLCV candles; optionally scoped to `simulation_runs` via `run_id`.
- **`stocks` 1:N `dividends`**: Corporate dividend declarations and payouts distributed across current shareholders.
- **`portfolios` 1:N `holdings` N:1 `stocks`**: Unique `(portfolio_id, stock_id)` composite key tracks each user's share balance, reserved shares, average cost, and realized P&L.
- **`portfolios` 1:N `portfolio_snapshots`** (`ON DELETE CASCADE`): Daily end-of-day equity snapshots captured by `sp_end_of_day`.
- **`users` 1:N `orders` N:1 `stocks`**: Tracks `MARKET`/`LIMIT` orders, reservations, and fills; optionally linked to `simulation_runs` and `engine_order_id`.
- **`orders` 1:N `trades`** (`fk_trades_buy_orders`, `fk_trades_sell_orders`): Nullable on either side so human-vs-agent or Path B broker fills can store the human order FK while keeping agent flow lightweight.
- **`agent_types` 1:N `agents` N:1 `simulation_runs`**: Links the 11 PRD archetypes to per-run agent instances; each `agents` row also links 1:1 to `users(role='AGENT')` so user and agent leaderboards share relational semantics.
- **`agents` 1:N `agent_pnl_snapshots`** (`fk_agent_pnl_snapshots_simulation_runs` `ON DELETE CASCADE`): Time-series equity/inventory/PnL snapshots per simulated nanosecond tick.
- **`market_events`**: Captures exogenous Shock Simulator events (`FLASH_CRASH`, `LIQUIDITY_CRISIS`, `VOL_SPIKE`, `NEWS_JUMP`) and automatic `CIRCUIT_BREAKER` alerts from `trg_stocks_after_update`.
- **`audit_log`** and **`app_config`**: Standalone operational tables for immutable trigger audit trails and runtime DB parameters (`SIGNUP_BONUS`, `CIRCUIT_BREAKER_PCT`, `MARKET_ORDER_SLIPPAGE_BUFFER`).
