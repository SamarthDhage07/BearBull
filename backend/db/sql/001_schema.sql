-- 001_schema.sql
-- BearBull MySQL 8.0+ Core Schema (InnoDB, utf8mb4, strict mode, 3NF/BCNF)

SET NAMES utf8mb4;

-- Configuration table (referenced by sp_register_user and trg_stocks_after_update)
CREATE TABLE IF NOT EXISTS app_config (
    config_key VARCHAR(64) NOT NULL,
    config_value VARCHAR(255) NOT NULL,
    description VARCHAR(255) NULL,
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    PRIMARY KEY (config_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO app_config (config_key, config_value, description) VALUES
    ('SIGNUP_BONUS', '100000.0000', 'Initial virtual INR bonus credited on user registration'),
    ('CIRCUIT_BREAKER_PCT', '10.0000', 'Price move percentage vs prev_close that logs a CIRCUIT_BREAKER event'),
    ('MARKET_ORDER_SLIPPAGE_BUFFER', '1.0500', 'Multiplier buffer for reserving cash on BUY MARKET orders');

-- Identity & Wallet
CREATE TABLE IF NOT EXISTS users (
    user_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    username VARCHAR(64) NOT NULL,
    email VARCHAR(255) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('TRADER','ADMIN','AGENT') NOT NULL DEFAULT 'TRADER',
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    last_login_at DATETIME(6) NULL,
    PRIMARY KEY (user_id),
    UNIQUE KEY uq_users_username (username),
    UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS wallets (
    wallet_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id BIGINT UNSIGNED NOT NULL,
    balance DECIMAL(18,4) NOT NULL DEFAULT 0.0000,
    reserved_balance DECIMAL(18,4) NOT NULL DEFAULT 0.0000,
    currency CHAR(3) NOT NULL DEFAULT 'INR',
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    PRIMARY KEY (wallet_id),
    UNIQUE KEY uq_wallets_user_id (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS wallet_transactions (
    wtx_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    wallet_id BIGINT UNSIGNED NOT NULL,
    txn_type ENUM('DEPOSIT','WITHDRAWAL','BUY_DEBIT','SELL_CREDIT','FEE','DIVIDEND','RESERVE','RELEASE','ADJUSTMENT') NOT NULL,
    amount DECIMAL(18,4) NOT NULL,
    balance_after DECIMAL(18,4) NOT NULL,
    order_id BIGINT UNSIGNED NULL,
    trade_id BIGINT UNSIGNED NULL,
    description VARCHAR(255) NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (wtx_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Market Master Data
CREATE TABLE IF NOT EXISTS sectors (
    sector_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    name VARCHAR(80) NOT NULL,
    PRIMARY KEY (sector_id),
    UNIQUE KEY uq_sectors_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS companies (
    company_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    name VARCHAR(160) NOT NULL,
    sector_id BIGINT UNSIGNED NOT NULL,
    description TEXT NULL,
    listed_on DATE NOT NULL,
    is_listed TINYINT(1) NOT NULL DEFAULT 1,
    PRIMARY KEY (company_id),
    UNIQUE KEY uq_companies_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stocks (
    stock_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NOT NULL,
    ticker VARCHAR(24) NOT NULL,
    tick_size DECIMAL(14,4) NOT NULL DEFAULT 0.0100,
    lot_size INT UNSIGNED NOT NULL DEFAULT 1,
    total_shares BIGINT UNSIGNED NOT NULL DEFAULT 1000000,
    current_price DECIMAL(14,4) NOT NULL,
    prev_close DECIMAL(14,4) NOT NULL,
    day_open DECIMAL(14,4) NOT NULL,
    day_high DECIMAL(14,4) NOT NULL,
    day_low DECIMAL(14,4) NOT NULL,
    day_volume DECIMAL(18,4) NOT NULL DEFAULT 0.0000,
    price_source ENUM('ENGINE','FEED') NOT NULL DEFAULT 'FEED',
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    PRIMARY KEY (stock_id),
    UNIQUE KEY uq_stocks_ticker (ticker)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS simulation_runs (
    run_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    external_run_id VARCHAR(64) NULL,
    experiment_code VARCHAR(32) NULL,
    genome_hash VARCHAR(64) NULL,
    seed BIGINT NULL,
    config_json JSON NULL,
    status ENUM('RUNNING','COMPLETED','ABORTED') NOT NULL DEFAULT 'RUNNING',
    started_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    ended_at DATETIME(6) NULL,
    ticks_processed INT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (run_id),
    UNIQUE KEY uq_simulation_runs_external_id (external_run_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_price_history (
    price_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    stock_id BIGINT UNSIGNED NOT NULL,
    run_id BIGINT UNSIGNED NULL,
    run_id_key BIGINT UNSIGNED GENERATED ALWAYS AS (COALESCE(run_id, 0)) STORED,
    interval_type ENUM('TICK','1M','5M','1D') NOT NULL,
    bucket_start DATETIME(6) NOT NULL,
    sim_ts_ns BIGINT NULL,
    open DECIMAL(14,4) NOT NULL,
    high DECIMAL(14,4) NOT NULL,
    low DECIMAL(14,4) NOT NULL,
    close DECIMAL(14,4) NOT NULL,
    volume DECIMAL(18,4) NOT NULL DEFAULT 0.0000,
    trade_count INT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (price_id),
    UNIQUE KEY uq_sph_bucket (stock_id, interval_type, bucket_start, run_id_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS dividends (
    dividend_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    stock_id BIGINT UNSIGNED NOT NULL,
    amount_per_share DECIMAL(14,4) NOT NULL,
    declared_on DATE NOT NULL,
    paid_on DATE NULL,
    status ENUM('DECLARED','PAID') NOT NULL DEFAULT 'DECLARED',
    PRIMARY KEY (dividend_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Trading & Portfolios
CREATE TABLE IF NOT EXISTS portfolios (
    portfolio_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id BIGINT UNSIGNED NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (portfolio_id),
    UNIQUE KEY uq_portfolios_user_id (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS holdings (
    holding_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    portfolio_id BIGINT UNSIGNED NOT NULL,
    stock_id BIGINT UNSIGNED NOT NULL,
    quantity DECIMAL(18,4) NOT NULL DEFAULT 0.0000,
    reserved_quantity DECIMAL(18,4) NOT NULL DEFAULT 0.0000,
    avg_buy_price DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
    realized_pnl DECIMAL(18,4) NOT NULL DEFAULT 0.0000,
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    PRIMARY KEY (holding_id),
    UNIQUE KEY uq_holdings_portfolio_stock (portfolio_id, stock_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS orders (
    order_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id BIGINT UNSIGNED NOT NULL,
    stock_id BIGINT UNSIGNED NOT NULL,
    run_id BIGINT UNSIGNED NULL,
    engine_order_id BIGINT UNSIGNED NULL,
    side ENUM('BUY','SELL') NOT NULL,
    order_type ENUM('MARKET','LIMIT') NOT NULL,
    time_in_force ENUM('DAY','GTC','IOC') NOT NULL DEFAULT 'DAY',
    quantity DECIMAL(18,4) NOT NULL,
    limit_price DECIMAL(14,4) NULL,
    filled_quantity DECIMAL(18,4) NOT NULL DEFAULT 0.0000,
    avg_fill_price DECIMAL(14,4) NULL,
    status ENUM('PENDING','PARTIAL','FILLED','CANCELLED','REJECTED') NOT NULL DEFAULT 'PENDING',
    reject_reason VARCHAR(255) NULL,
    reserved_amount DECIMAL(18,4) NOT NULL DEFAULT 0.0000,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    PRIMARY KEY (order_id),
    UNIQUE KEY uq_orders_engine_run (engine_order_id, run_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS trades (
    trade_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    stock_id BIGINT UNSIGNED NOT NULL,
    run_id BIGINT UNSIGNED NULL,
    buy_order_id BIGINT UNSIGNED NULL,
    sell_order_id BIGINT UNSIGNED NULL,
    buyer_user_id BIGINT UNSIGNED NULL,
    seller_user_id BIGINT UNSIGNED NULL,
    price DECIMAL(14,4) NOT NULL,
    quantity DECIMAL(18,4) NOT NULL,
    executed_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    sim_ts_ns BIGINT NULL,
    PRIMARY KEY (trade_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Simulation & Agents
CREATE TABLE IF NOT EXISTS agent_types (
    agent_type_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    name VARCHAR(64) NOT NULL,
    description VARCHAR(255) NULL,
    PRIMARY KEY (agent_type_id),
    UNIQUE KEY uq_agent_types_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agents (
    agent_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id BIGINT UNSIGNED NOT NULL,
    agent_type_id BIGINT UNSIGNED NOT NULL,
    display_name VARCHAR(80) NOT NULL,
    run_id BIGINT UNSIGNED NULL,
    PRIMARY KEY (agent_id),
    UNIQUE KEY uq_agents_user_id (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_pnl_snapshots (
    snapshot_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    run_id BIGINT UNSIGNED NOT NULL,
    agent_id BIGINT UNSIGNED NOT NULL,
    sim_ts_ns BIGINT NOT NULL,
    cash DECIMAL(18,4) NOT NULL,
    inventory DECIMAL(18,4) NOT NULL,
    equity DECIMAL(18,4) NOT NULL,
    realized_pnl DECIMAL(18,4) NOT NULL DEFAULT 0.0000,
    unrealized_pnl DECIMAL(18,4) NOT NULL DEFAULT 0.0000,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (snapshot_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS market_events (
    event_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    run_id BIGINT UNSIGNED NULL,
    stock_id BIGINT UNSIGNED NULL,
    event_type ENUM('FLASH_CRASH','LIQUIDITY_CRISIS','VOL_SPIKE','NEWS_JUMP','CIRCUIT_BREAKER','HALT') NOT NULL,
    magnitude DECIMAL(10,4) NOT NULL DEFAULT 1.0000,
    details VARCHAR(255) NULL,
    sim_ts_ns BIGINT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (event_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Analytics & Audit
CREATE TABLE IF NOT EXISTS portfolio_snapshots (
    snapshot_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    portfolio_id BIGINT UNSIGNED NOT NULL,
    snapshot_date DATE NOT NULL,
    cash_value DECIMAL(18,4) NOT NULL,
    holdings_value DECIMAL(18,4) NOT NULL,
    total_value DECIMAL(18,4) NOT NULL,
    PRIMARY KEY (snapshot_id),
    UNIQUE KEY uq_portfolio_snapshots_date (portfolio_id, snapshot_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_log (
    audit_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    table_name VARCHAR(64) NOT NULL,
    record_id BIGINT UNSIGNED NOT NULL,
    action ENUM('INSERT','UPDATE','DELETE') NOT NULL,
    old_json JSON NULL,
    new_json JSON NULL,
    changed_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (audit_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
