-- 003_functions.sql
-- Stored functions for wallet, portfolio, pricing, and analytics

DELIMITER $$

DROP FUNCTION IF EXISTS fn_available_balance$$
CREATE FUNCTION fn_available_balance(p_user_id BIGINT UNSIGNED)
RETURNS DECIMAL(18,4)
READS SQL DATA
BEGIN
    DECLARE v_avail DECIMAL(18,4) DEFAULT 0.0000;
    SELECT COALESCE(balance - reserved_balance, 0.0000)
      INTO v_avail
      FROM wallets
     WHERE user_id = p_user_id
     LIMIT 1;
    RETURN COALESCE(v_avail, 0.0000);
END$$

DROP FUNCTION IF EXISTS fn_day_change_pct$$
CREATE FUNCTION fn_day_change_pct(p_stock_id BIGINT UNSIGNED)
RETURNS DECIMAL(10,4)
READS SQL DATA
BEGIN
    DECLARE v_curr DECIMAL(14,4) DEFAULT 0.0000;
    DECLARE v_prev DECIMAL(14,4) DEFAULT 0.0000;
    SELECT current_price, prev_close
      INTO v_curr, v_prev
      FROM stocks
     WHERE stock_id = p_stock_id
     LIMIT 1;
    IF v_prev IS NULL OR v_prev <= 0 THEN
        RETURN 0.0000;
    END IF;
    RETURN ROUND(((v_curr - v_prev) / v_prev) * 100.0, 4);
END$$

DROP FUNCTION IF EXISTS fn_new_avg_price$$
CREATE FUNCTION fn_new_avg_price(
    p_old_qty DECIMAL(18,4),
    p_old_avg DECIMAL(14,4),
    p_buy_qty DECIMAL(18,4),
    p_buy_price DECIMAL(14,4)
)
RETURNS DECIMAL(14,4)
DETERMINISTIC
BEGIN
    DECLARE v_total_qty DECIMAL(18,4);
    SET v_total_qty = COALESCE(p_old_qty, 0) + COALESCE(p_buy_qty, 0);
    IF v_total_qty <= 0 THEN
        RETURN 0.0000;
    END IF;
    RETURN ROUND(
        (COALESCE(p_old_qty, 0) * COALESCE(p_old_avg, 0) + COALESCE(p_buy_qty, 0) * COALESCE(p_buy_price, 0)) / v_total_qty,
        4
    );
END$$

DROP FUNCTION IF EXISTS fn_order_notional$$
CREATE FUNCTION fn_order_notional(p_qty DECIMAL(18,4), p_price DECIMAL(14,4))
RETURNS DECIMAL(18,4)
DETERMINISTIC
BEGIN
    RETURN ROUND(COALESCE(p_qty, 0) * COALESCE(p_price, 0), 4);
END$$

DROP FUNCTION IF EXISTS fn_portfolio_value$$
CREATE FUNCTION fn_portfolio_value(p_user_id BIGINT UNSIGNED)
RETURNS DECIMAL(18,4)
READS SQL DATA
BEGIN
    DECLARE v_cash DECIMAL(18,4) DEFAULT 0.0000;
    DECLARE v_holdings_val DECIMAL(18,4) DEFAULT 0.0000;

    SELECT COALESCE(balance, 0.0000)
      INTO v_cash
      FROM wallets
     WHERE user_id = p_user_id
     LIMIT 1;

    SELECT COALESCE(SUM(h.quantity * s.current_price), 0.0000)
      INTO v_holdings_val
      FROM portfolios p
      INNER JOIN holdings h ON h.portfolio_id = p.portfolio_id
      INNER JOIN stocks s ON s.stock_id = h.stock_id
     WHERE p.user_id = p_user_id;

    RETURN ROUND(COALESCE(v_cash, 0.0000) + COALESCE(v_holdings_val, 0.0000), 4);
END$$

DROP FUNCTION IF EXISTS fn_unrealized_pnl$$
CREATE FUNCTION fn_unrealized_pnl(p_user_id BIGINT UNSIGNED, p_stock_id BIGINT UNSIGNED)
RETURNS DECIMAL(18,4)
READS SQL DATA
BEGIN
    DECLARE v_pnl DECIMAL(18,4) DEFAULT 0.0000;
    SELECT COALESCE((s.current_price - h.avg_buy_price) * h.quantity, 0.0000)
      INTO v_pnl
      FROM portfolios p
      INNER JOIN holdings h ON h.portfolio_id = p.portfolio_id
      INNER JOIN stocks s ON s.stock_id = h.stock_id
     WHERE p.user_id = p_user_id
       AND h.stock_id = p_stock_id
     LIMIT 1;
    RETURN ROUND(COALESCE(v_pnl, 0.0000), 4);
END$$

DROP FUNCTION IF EXISTS fn_sma$$
CREATE FUNCTION fn_sma(
    p_stock_id BIGINT UNSIGNED,
    p_n_periods INT UNSIGNED,
    p_interval_type VARCHAR(8)
)
RETURNS DECIMAL(14,4)
READS SQL DATA
BEGIN
    DECLARE v_sma DECIMAL(14,4) DEFAULT 0.0000;
    DECLARE v_n INT UNSIGNED;
    SET v_n = GREATEST(1, COALESCE(p_n_periods, 5));

    SELECT ROUND(AVG(t.close), 4)
      INTO v_sma
      FROM (
          SELECT close
            FROM stock_price_history
           WHERE stock_id = p_stock_id
             AND interval_type = COALESCE(NULLIF(UPPER(TRIM(p_interval_type)), ''), '1D')
           ORDER BY bucket_start DESC
           LIMIT v_n
      ) t;

    RETURN COALESCE(v_sma, 0.0000);
END$$

DELIMITER ;
