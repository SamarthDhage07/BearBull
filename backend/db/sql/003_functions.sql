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

DELIMITER ;
