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

DELIMITER ;
