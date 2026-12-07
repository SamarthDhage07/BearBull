-- 002_constraints_indexes.sql
-- Foreign keys, CHECK constraints, and query-justified indexes

-- ======================== FOREIGN KEYS ========================
ALTER TABLE wallets
    ADD CONSTRAINT fk_wallets_users
    FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE RESTRICT;

ALTER TABLE wallet_transactions
    ADD CONSTRAINT fk_wallet_transactions_wallets
    FOREIGN KEY (wallet_id) REFERENCES wallets (wallet_id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_wallet_transactions_orders
    FOREIGN KEY (order_id) REFERENCES orders (order_id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_wallet_transactions_trades
    FOREIGN KEY (trade_id) REFERENCES trades (trade_id) ON DELETE RESTRICT;

ALTER TABLE companies
    ADD CONSTRAINT fk_companies_sectors
    FOREIGN KEY (sector_id) REFERENCES sectors (sector_id) ON DELETE RESTRICT;

ALTER TABLE stocks
    ADD CONSTRAINT fk_stocks_companies
    FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT;

ALTER TABLE stock_price_history
    ADD CONSTRAINT fk_stock_price_history_stocks
    FOREIGN KEY (stock_id) REFERENCES stocks (stock_id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_stock_price_history_simulation_runs
    FOREIGN KEY (run_id) REFERENCES simulation_runs (run_id) ON DELETE RESTRICT;

ALTER TABLE dividends
    ADD CONSTRAINT fk_dividends_stocks
    FOREIGN KEY (stock_id) REFERENCES stocks (stock_id) ON DELETE RESTRICT;

ALTER TABLE portfolios
    ADD CONSTRAINT fk_portfolios_users
    FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE RESTRICT;

ALTER TABLE holdings
    ADD CONSTRAINT fk_holdings_portfolios
    FOREIGN KEY (portfolio_id) REFERENCES portfolios (portfolio_id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_holdings_stocks
    FOREIGN KEY (stock_id) REFERENCES stocks (stock_id) ON DELETE RESTRICT;

ALTER TABLE orders
    ADD CONSTRAINT fk_orders_users
    FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_orders_stocks
    FOREIGN KEY (stock_id) REFERENCES stocks (stock_id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_orders_simulation_runs
    FOREIGN KEY (run_id) REFERENCES simulation_runs (run_id) ON DELETE RESTRICT;

ALTER TABLE trades
    ADD CONSTRAINT fk_trades_stocks
    FOREIGN KEY (stock_id) REFERENCES stocks (stock_id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_trades_simulation_runs
    FOREIGN KEY (run_id) REFERENCES simulation_runs (run_id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_trades_buy_orders
    FOREIGN KEY (buy_order_id) REFERENCES orders (order_id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_trades_sell_orders
    FOREIGN KEY (sell_order_id) REFERENCES orders (order_id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_trades_buyer_users
    FOREIGN KEY (buyer_user_id) REFERENCES users (user_id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_trades_seller_users
    FOREIGN KEY (seller_user_id) REFERENCES users (user_id) ON DELETE RESTRICT;

ALTER TABLE agents
    ADD CONSTRAINT fk_agents_users
    FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_agents_agent_types
    FOREIGN KEY (agent_type_id) REFERENCES agent_types (agent_type_id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_agents_simulation_runs
    FOREIGN KEY (run_id) REFERENCES simulation_runs (run_id) ON DELETE RESTRICT;

ALTER TABLE agent_pnl_snapshots
    ADD CONSTRAINT fk_agent_pnl_snapshots_simulation_runs
    FOREIGN KEY (run_id) REFERENCES simulation_runs (run_id) ON DELETE CASCADE,
    ADD CONSTRAINT fk_agent_pnl_snapshots_agents
    FOREIGN KEY (agent_id) REFERENCES agents (agent_id) ON DELETE RESTRICT;

ALTER TABLE market_events
    ADD CONSTRAINT fk_market_events_simulation_runs
    FOREIGN KEY (run_id) REFERENCES simulation_runs (run_id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_market_events_stocks
    FOREIGN KEY (stock_id) REFERENCES stocks (stock_id) ON DELETE RESTRICT;

ALTER TABLE portfolio_snapshots
    ADD CONSTRAINT fk_portfolio_snapshots_portfolios
    FOREIGN KEY (portfolio_id) REFERENCES portfolios (portfolio_id) ON DELETE CASCADE;

-- ======================== CHECK CONSTRAINTS ========================
ALTER TABLE wallets
    ADD CONSTRAINT chk_wallets_balance_nonneg CHECK (balance >= 0),
    ADD CONSTRAINT chk_wallets_reserved_bounds CHECK (reserved_balance >= 0 AND reserved_balance <= balance);

ALTER TABLE stocks
    ADD CONSTRAINT chk_stocks_tick_size_pos CHECK (tick_size > 0),
    ADD CONSTRAINT chk_stocks_lot_size_pos CHECK (lot_size >= 1),
    ADD CONSTRAINT chk_stocks_price_pos CHECK (current_price > 0 AND prev_close > 0 AND day_open > 0 AND day_high > 0 AND day_low > 0),
    ADD CONSTRAINT chk_stocks_day_volume_nonneg CHECK (day_volume >= 0);

ALTER TABLE stock_price_history
    ADD CONSTRAINT chk_sph_ohlc_pos CHECK (open > 0 AND high > 0 AND low > 0 AND close > 0),
    ADD CONSTRAINT chk_sph_high_low CHECK (high >= low),
    ADD CONSTRAINT chk_sph_volume_nonneg CHECK (volume >= 0);

ALTER TABLE dividends
    ADD CONSTRAINT chk_dividends_amount_pos CHECK (amount_per_share > 0);

ALTER TABLE holdings
    ADD CONSTRAINT chk_holdings_qty_nonneg CHECK (quantity >= 0),
    ADD CONSTRAINT chk_holdings_reserved_bounds CHECK (reserved_quantity >= 0 AND reserved_quantity <= quantity),
    ADD CONSTRAINT chk_holdings_avg_price_nonneg CHECK (avg_buy_price >= 0);

ALTER TABLE orders
    ADD CONSTRAINT chk_orders_qty_pos CHECK (quantity > 0),
    ADD CONSTRAINT chk_orders_filled_bounds CHECK (filled_quantity >= 0 AND filled_quantity <= quantity),
    ADD CONSTRAINT chk_orders_limit_price_req CHECK (
        (order_type = 'MARKET' AND (limit_price IS NULL OR limit_price > 0))
        OR (order_type = 'LIMIT' AND limit_price IS NOT NULL AND limit_price > 0)
    ),
    ADD CONSTRAINT chk_orders_reserved_nonneg CHECK (reserved_amount >= 0);

ALTER TABLE trades
    ADD CONSTRAINT chk_trades_price_pos CHECK (price > 0),
    ADD CONSTRAINT chk_trades_qty_pos CHECK (quantity > 0),
    ADD CONSTRAINT chk_trades_side_present CHECK (buy_order_id IS NOT NULL OR sell_order_id IS NOT NULL);

-- ======================== INDEXES ========================
-- Market & price history range scans
CREATE INDEX idx_sph_stock_interval_bucket ON stock_price_history (stock_id, interval_type, bucket_start);
CREATE INDEX idx_companies_sector ON companies (sector_id);
CREATE FULLTEXT INDEX ft_companies_search ON companies (name, description);

-- Order book depth, user order history, EOD sweeps
CREATE INDEX idx_orders_book_depth ON orders (stock_id, status, side, limit_price, created_at);
CREATE INDEX idx_orders_user_created ON orders (user_id, created_at DESC);
CREATE INDEX idx_orders_status_tif ON orders (status, time_in_force);

-- Trade tape & user trade history
CREATE INDEX idx_trades_stock_executed ON trades (stock_id, executed_at DESC);
CREATE INDEX idx_trades_buyer_executed ON trades (buyer_user_id, executed_at);
CREATE INDEX idx_trades_seller_executed ON trades (seller_user_id, executed_at);

-- Wallet statement
CREATE INDEX idx_wtx_wallet_created ON wallet_transactions (wallet_id, created_at DESC);

-- Holdings lookup by stock (dividend payout)
CREATE INDEX idx_holdings_stock ON holdings (stock_id);

-- Agent PnL snapshots & audit log
CREATE INDEX idx_agent_pnl_run_agent_ts ON agent_pnl_snapshots (run_id, agent_id, sim_ts_ns);
CREATE INDEX idx_market_events_stock_created ON market_events (stock_id, created_at DESC);
CREATE INDEX idx_audit_log_table_record ON audit_log (table_name, record_id, changed_at DESC);
