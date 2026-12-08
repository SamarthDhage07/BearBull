-- 004_views.sql
-- Relational views for wallet statements, market overview, order book, portfolios, and leaderboards

CREATE OR REPLACE VIEW v_wallet_statement AS
SELECT
    wt.wtx_id,
    wt.wallet_id,
    w.user_id,
    u.username,
    wt.txn_type,
    wt.amount,
    wt.balance_after,
    wt.order_id,
    wt.trade_id,
    wt.description,
    wt.created_at,
    SUM(wt.amount) OVER (
        PARTITION BY wt.wallet_id
        ORDER BY wt.created_at ASC, wt.wtx_id ASC
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS running_ledger_balance
FROM wallet_transactions wt
INNER JOIN wallets w ON w.wallet_id = wt.wallet_id
INNER JOIN users u ON u.user_id = w.user_id;

CREATE OR REPLACE VIEW v_market_overview AS
SELECT
    s.stock_id,
    s.company_id,
    c.name AS company_name,
    sec.sector_id,
    sec.name AS sector_name,
    s.ticker,
    s.tick_size,
    s.lot_size,
    s.total_shares,
    s.current_price,
    s.prev_close,
    s.day_open,
    s.day_high,
    s.day_low,
    s.day_volume,
    (s.current_price - s.prev_close) AS day_change,
    fn_day_change_pct(s.stock_id) AS day_change_pct,
    ROUND(s.current_price * s.total_shares, 4) AS market_cap,
    s.price_source,
    s.is_active,
    c.is_listed,
    COALESCE(
        (
            SELECT MAX(h.high)
              FROM stock_price_history h
             WHERE h.stock_id = s.stock_id
               AND h.interval_type = '1D'
               AND h.bucket_start >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 365 DAY)
        ),
        s.day_high
    ) AS high_52w,
    COALESCE(
        (
            SELECT MIN(h.low)
              FROM stock_price_history h
             WHERE h.stock_id = s.stock_id
               AND h.interval_type = '1D'
               AND h.bucket_start >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 365 DAY)
        ),
        s.day_low
    ) AS low_52w,
    s.updated_at
FROM stocks s
INNER JOIN companies c ON c.company_id = s.company_id
INNER JOIN sectors sec ON sec.sector_id = c.sector_id;

CREATE OR REPLACE VIEW v_top_movers AS
SELECT
    stock_id,
    ticker,
    company_name,
    sector_name,
    current_price,
    prev_close,
    day_change,
    day_change_pct,
    day_volume,
    RANK() OVER (ORDER BY day_change_pct DESC, day_volume DESC) AS gainer_rank,
    RANK() OVER (ORDER BY day_change_pct ASC, day_volume DESC) AS loser_rank
FROM v_market_overview
WHERE is_active = 1 AND is_listed = 1;

CREATE OR REPLACE VIEW v_sector_performance AS
SELECT
    sec.sector_id,
    sec.name AS sector_name,
    COUNT(s.stock_id) AS stock_count,
    ROUND(AVG(fn_day_change_pct(s.stock_id)), 4) AS avg_change_pct,
    COALESCE(SUM(s.day_volume), 0.0000) AS total_day_volume,
    COALESCE(SUM(s.current_price * s.total_shares), 0.0000) AS total_market_cap
FROM sectors sec
INNER JOIN companies c ON c.sector_id = sec.sector_id
INNER JOIN stocks s ON s.company_id = c.company_id
WHERE s.is_active = 1 AND c.is_listed = 1
GROUP BY sec.sector_id, sec.name
HAVING COUNT(s.stock_id) > 0;

CREATE OR REPLACE VIEW v_order_book_depth AS
SELECT
    o.stock_id,
    s.ticker,
    o.side,
    o.limit_price AS price,
    SUM(o.quantity - o.filled_quantity) AS remaining_quantity,
    COUNT(*) AS order_count
FROM orders o
INNER JOIN stocks s ON s.stock_id = o.stock_id
WHERE o.order_type = 'LIMIT'
  AND o.status IN ('PENDING', 'PARTIAL')
  AND (o.quantity - o.filled_quantity) > 0
GROUP BY o.stock_id, s.ticker, o.side, o.limit_price;

CREATE OR REPLACE VIEW v_portfolio_holdings AS
SELECT
    p.portfolio_id,
    p.user_id,
    u.username,
    h.holding_id,
    h.stock_id,
    s.ticker,
    c.name AS company_name,
    sec.name AS sector_name,
    h.quantity,
    h.reserved_quantity,
    (h.quantity - h.reserved_quantity) AS available_quantity,
    h.avg_buy_price,
    s.current_price,
    ROUND(h.quantity * h.avg_buy_price, 4) AS cost_basis,
    ROUND(h.quantity * s.current_price, 4) AS market_value,
    ROUND((s.current_price - h.avg_buy_price) * h.quantity, 4) AS unrealized_pnl,
    CASE
        WHEN h.quantity > 0 AND h.avg_buy_price > 0
        THEN ROUND(((s.current_price - h.avg_buy_price) / h.avg_buy_price) * 100.0, 4)
        ELSE 0.0000
    END AS unrealized_pnl_pct,
    h.realized_pnl,
    h.updated_at
FROM holdings h
INNER JOIN portfolios p ON p.portfolio_id = h.portfolio_id
INNER JOIN users u ON u.user_id = p.user_id
INNER JOIN stocks s ON s.stock_id = h.stock_id
INNER JOIN companies c ON c.company_id = s.company_id
INNER JOIN sectors sec ON sec.sector_id = c.sector_id
WHERE h.quantity > 0 OR h.realized_pnl <> 0;

CREATE OR REPLACE VIEW v_user_portfolio_summary AS
SELECT
    u.user_id,
    u.username,
    u.role,
    w.balance AS wallet_balance,
    w.reserved_balance,
    (w.balance - w.reserved_balance) AS available_balance,
    COALESCE(SUM(h.quantity * h.avg_buy_price), 0.0000) AS invested_cost,
    COALESCE(SUM(h.quantity * s.current_price), 0.0000) AS holdings_market_value,
    ROUND(w.balance + COALESCE(SUM(h.quantity * s.current_price), 0.0000), 4) AS total_equity,
    COALESCE(SUM(h.realized_pnl), 0.0000) AS realized_pnl,
    COALESCE(SUM((s.current_price - h.avg_buy_price) * h.quantity), 0.0000) AS unrealized_pnl,
    ROUND(
        COALESCE(SUM(h.realized_pnl), 0.0000) + COALESCE(SUM((s.current_price - h.avg_buy_price) * h.quantity), 0.0000),
        4
    ) AS total_pnl,
    CASE
        WHEN COALESCE(SUM(h.quantity * h.avg_buy_price), 0) > 0
        THEN ROUND(
            (COALESCE(SUM((s.current_price - h.avg_buy_price) * h.quantity), 0.0000) / SUM(h.quantity * h.avg_buy_price)) * 100.0,
            4
        )
        ELSE 0.0000
    END AS holdings_return_pct
FROM users u
INNER JOIN wallets w ON w.user_id = u.user_id
INNER JOIN portfolios p ON p.user_id = u.user_id
LEFT JOIN holdings h ON h.portfolio_id = p.portfolio_id
LEFT JOIN stocks s ON s.stock_id = h.stock_id
GROUP BY u.user_id, u.username, u.role, w.balance, w.reserved_balance;

CREATE OR REPLACE VIEW v_transaction_history AS
SELECT
    t.trade_id,
    t.stock_id,
    s.ticker,
    c.name AS company_name,
    t.run_id,
    t.buyer_user_id AS user_id,
    'BUY' AS side,
    t.buy_order_id AS order_id,
    t.price,
    t.quantity,
    ROUND(t.price * t.quantity, 4) AS notional,
    t.executed_at,
    t.sim_ts_ns,
    SUM(-ROUND(t.price * t.quantity, 4)) OVER (
        PARTITION BY t.buyer_user_id
        ORDER BY t.executed_at ASC, t.trade_id ASC
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS running_cash_flow
FROM trades t
INNER JOIN stocks s ON s.stock_id = t.stock_id
INNER JOIN companies c ON c.company_id = s.company_id
WHERE t.buyer_user_id IS NOT NULL

UNION ALL

SELECT
    t.trade_id,
    t.stock_id,
    s.ticker,
    c.name AS company_name,
    t.run_id,
    t.seller_user_id AS user_id,
    'SELL' AS side,
    t.sell_order_id AS order_id,
    t.price,
    t.quantity,
    ROUND(t.price * t.quantity, 4) AS notional,
    t.executed_at,
    t.sim_ts_ns,
    SUM(ROUND(t.price * t.quantity, 4)) OVER (
        PARTITION BY t.seller_user_id
        ORDER BY t.executed_at ASC, t.trade_id ASC
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS running_cash_flow
FROM trades t
INNER JOIN stocks s ON s.stock_id = t.stock_id
INNER JOIN companies c ON c.company_id = s.company_id
WHERE t.seller_user_id IS NOT NULL;

CREATE OR REPLACE VIEW v_leaderboard_users AS
SELECT
    RANK() OVER (ORDER BY (vps.total_equity - 100000.0000) DESC, vps.total_equity DESC) AS rank_pos,
    vps.user_id,
    vps.username,
    vps.wallet_balance,
    vps.holdings_market_value,
    vps.total_equity,
    vps.realized_pnl,
    vps.unrealized_pnl,
    vps.total_pnl,
    ROUND(((vps.total_equity - 100000.0000) / 100000.0000) * 100.0, 4) AS total_return_pct
FROM v_user_portfolio_summary vps
WHERE vps.role = 'TRADER';

CREATE OR REPLACE VIEW v_leaderboard_agents AS
SELECT
    RANK() OVER (PARTITION BY snap.run_id ORDER BY snap.equity DESC, snap.unrealized_pnl DESC) AS rank_pos,
    snap.run_id,
    sr.external_run_id,
    a.agent_id,
    a.display_name,
    atp.name AS archetype,
    snap.sim_ts_ns,
    snap.cash,
    snap.inventory,
    snap.equity,
    snap.realized_pnl,
    snap.unrealized_pnl
FROM agent_pnl_snapshots snap
INNER JOIN agents a ON a.agent_id = snap.agent_id
INNER JOIN agent_types atp ON atp.agent_type_id = a.agent_type_id
INNER JOIN simulation_runs sr ON sr.run_id = snap.run_id
INNER JOIN (
    SELECT run_id, agent_id, MAX(sim_ts_ns) AS max_ts
    FROM agent_pnl_snapshots
    GROUP BY run_id, agent_id
) latest ON latest.run_id = snap.run_id
        AND latest.agent_id = snap.agent_id
        AND latest.max_ts = snap.sim_ts_ns;
