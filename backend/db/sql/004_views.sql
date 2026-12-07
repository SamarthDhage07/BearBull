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
