-- 008_demo_queries.sql
-- Comprehensive DBMS showcase queries demonstrating every required relational SQL concept (Section 4.6)

-- 1. INNER JOIN: Orders joined with users, stocks, and companies
SELECT o.order_id, u.username, s.ticker, c.name AS company_name, o.side, o.order_type, o.quantity, o.status
FROM orders o
INNER JOIN users u ON u.user_id = o.user_id
INNER JOIN stocks s ON s.stock_id = o.stock_id
INNER JOIN companies c ON c.company_id = s.company_id
ORDER BY o.created_at DESC
LIMIT 20;

-- 2. LEFT JOIN: Human users who have never placed an order
SELECT u.user_id, u.username, u.email, w.balance
FROM users u
INNER JOIN wallets w ON w.user_id = u.user_id
LEFT JOIN orders o ON o.user_id = u.user_id
WHERE u.role = 'TRADER' AND o.order_id IS NULL;

-- 3. RIGHT JOIN: Stocks that currently have zero orders placed
SELECT s.stock_id, s.ticker, s.current_price, COUNT(o.order_id) AS order_count
FROM orders o
RIGHT JOIN stocks s ON s.stock_id = o.stock_id
GROUP BY s.stock_id, s.ticker, s.current_price
HAVING COUNT(o.order_id) = 0;

-- 4. SELF-JOIN: Pairs of listed companies in the same sector compared by share price
SELECT
    c1.name AS company_a,
    s1.ticker AS ticker_a,
    s1.current_price AS price_a,
    c2.name AS company_b,
    s2.ticker AS ticker_b,
    s2.current_price AS price_b,
    ROUND(s1.current_price - s2.current_price, 2) AS price_diff
FROM companies c1
INNER JOIN stocks s1 ON s1.company_id = c1.company_id
INNER JOIN companies c2 ON c2.sector_id = c1.sector_id AND c1.company_id < c2.company_id
INNER JOIN stocks s2 ON s2.company_id = c2.company_id;

-- 5. CROSS JOIN: Cartesian grid of stocks x supported candle intervals
SELECT s.ticker, iv.interval_type
FROM stocks s
CROSS JOIN (
    SELECT 'TICK' AS interval_type
    UNION ALL SELECT '1M'
    UNION ALL SELECT '5M'
    UNION ALL SELECT '1D'
) iv
ORDER BY s.ticker, iv.interval_type;

-- 6. CORRELATED SUBQUERY: Stocks currently trading above their own sector's average price
SELECT s.stock_id, s.ticker, sec.name AS sector_name, s.current_price
FROM stocks s
INNER JOIN companies c ON c.company_id = s.company_id
INNER JOIN sectors sec ON sec.sector_id = c.sector_id
WHERE s.current_price > (
    SELECT AVG(s2.current_price)
    FROM stocks s2
    INNER JOIN companies c2 ON c2.company_id = s2.company_id
    WHERE c2.sector_id = c.sector_id
);

-- 7. SCALAR SUBQUERY: Each stock's price vs exchange-wide average price
SELECT
    s.ticker,
    s.current_price,
    ROUND((SELECT AVG(current_price) FROM stocks WHERE is_active = 1), 2) AS market_avg_price
FROM stocks s
WHERE s.is_active = 1;

-- 8. IN / NOT IN: Active stocks in Technology or Financials vs stocks with no dividends declared
SELECT s.ticker, sec.name AS sector_name
FROM stocks s
INNER JOIN companies c ON c.company_id = s.company_id
INNER JOIN sectors sec ON sec.sector_id = c.sector_id
WHERE sec.name IN ('Technology', 'Financials')
  AND s.stock_id NOT IN (SELECT DISTINCT stock_id FROM dividends);

-- 9. EXISTS / NOT EXISTS: Traders who hold at least one equity position vs traders with zero holdings
SELECT u.username,
       CASE
           WHEN EXISTS (
               SELECT 1 FROM portfolios p
               INNER JOIN holdings h ON h.portfolio_id = p.portfolio_id
               WHERE p.user_id = u.user_id AND h.quantity > 0
           ) THEN 'INVESTED'
           ELSE 'ALL_CASH'
       END AS portfolio_state
FROM users u
WHERE u.role = 'TRADER';

-- 10. DERIVED TABLE: Top 3 highest-volume stocks joined with sector metadata
SELECT top_s.ticker, top_s.day_volume, sec.name AS sector_name
FROM (
    SELECT stock_id, company_id, ticker, day_volume
    FROM stocks
    WHERE is_active = 1
    ORDER BY day_volume DESC
    LIMIT 3
) top_s
INNER JOIN companies c ON c.company_id = top_s.company_id
INNER JOIN sectors sec ON sec.sector_id = c.sector_id;

-- 11. CTE & RECURSIVE CTE: Gap-free 14-day calendar series left-joined to daily candles for BBX
WITH RECURSIVE date_series AS (
    SELECT DATE_SUB(UTC_DATE(), INTERVAL 13 DAY) AS dt
    UNION ALL
    SELECT DATE_ADD(dt, INTERVAL 1 DAY)
    FROM date_series
    WHERE dt < UTC_DATE()
),
bbx_daily AS (
    SELECT DATE(h.bucket_start) AS dt, MAX(h.close) AS close_price, SUM(h.volume) AS day_vol
    FROM stock_price_history h
    INNER JOIN stocks s ON s.stock_id = h.stock_id
    WHERE s.ticker = 'BBX' AND h.interval_type = '1D'
    GROUP BY DATE(h.bucket_start)
)
SELECT ds.dt, b.close_price, COALESCE(b.day_vol, 0.0000) AS volume
FROM date_series ds
LEFT JOIN bbx_daily b ON b.dt = ds.dt
ORDER BY ds.dt ASC;

-- 12. UNION / UNION ALL: Combined market activity feed (orders + market events)
SELECT 'ORDER' AS event_category, CAST(order_id AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS ref_id, created_at AS event_ts
FROM orders
UNION ALL
SELECT 'MARKET_EVENT' AS event_category, CAST(event_type AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS ref_id, created_at AS event_ts
FROM market_events
ORDER BY event_ts DESC
LIMIT 20;

-- 13. WINDOW FUNCTIONS (RANK, ROW_NUMBER, LAG, SUM OVER, moving average): Daily candle analytics
SELECT
    s.ticker,
    h.bucket_start,
    h.close,
    ROW_NUMBER() OVER (PARTITION BY h.stock_id ORDER BY h.bucket_start DESC) AS recency_num,
    RANK() OVER (PARTITION BY h.stock_id ORDER BY h.volume DESC) AS volume_rank,
    LAG(h.close) OVER (PARTITION BY h.stock_id ORDER BY h.bucket_start ASC) AS prev_close,
    ROUND(AVG(h.close) OVER (PARTITION BY h.stock_id ORDER BY h.bucket_start ASC ROWS BETWEEN 4 PRECEDING AND CURRENT ROW), 4) AS ma_5,
    SUM(h.volume) OVER (PARTITION BY h.stock_id ORDER BY h.bucket_start ASC) AS cumulative_volume
FROM stock_price_history h
INNER JOIN stocks s ON s.stock_id = h.stock_id
WHERE h.interval_type = '1D'
ORDER BY s.ticker, h.bucket_start DESC
LIMIT 30;

-- 14. GROUP BY / HAVING + CASE: Sector liquidity classification
SELECT
    sec.name AS sector_name,
    COUNT(s.stock_id) AS num_stocks,
    ROUND(SUM(s.day_volume), 2) AS total_volume,
    CASE
        WHEN SUM(s.day_volume) >= 300000 THEN 'HIGH_LIQUIDITY'
        WHEN SUM(s.day_volume) >= 100000 THEN 'MEDIUM_LIQUIDITY'
        ELSE 'LOW_LIQUIDITY'
    END AS liquidity_tier
FROM sectors sec
INNER JOIN companies c ON c.sector_id = sec.sector_id
INNER JOIN stocks s ON s.company_id = c.company_id
WHERE s.is_active = 1
GROUP BY sec.sector_id, sec.name
HAVING COUNT(s.stock_id) >= 1
ORDER BY total_volume DESC;
