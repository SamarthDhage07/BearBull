-- 006_triggers.sql
-- Triggers enforcing business invariants, automated provisioning, circuit breakers, and audit logging

DELIMITER $$

DROP TRIGGER IF EXISTS trg_users_after_insert$$
CREATE TRIGGER trg_users_after_insert
AFTER INSERT ON users
FOR EACH ROW
BEGIN
    DECLARE v_bonus DECIMAL(18,4) DEFAULT 100000.0000;
    DECLARE v_bonus_raw VARCHAR(255);
    DECLARE v_wallet_id BIGINT UNSIGNED;

    IF NEW.role = 'AGENT' THEN
        SET v_bonus = 0.0000;
    ELSE
        SELECT config_value INTO v_bonus_raw
          FROM app_config
         WHERE config_key = 'SIGNUP_BONUS'
         LIMIT 1;
        IF v_bonus_raw IS NOT NULL THEN
            SET v_bonus = CAST(v_bonus_raw AS DECIMAL(18,4));
        END IF;
    END IF;

    INSERT INTO wallets (user_id, balance, reserved_balance, currency)
    VALUES (NEW.user_id, v_bonus, 0.0000, 'INR');
    SET v_wallet_id = LAST_INSERT_ID();

    IF v_bonus > 0 THEN
        INSERT INTO wallet_transactions (wallet_id, txn_type, amount, balance_after, description)
        VALUES (v_wallet_id, 'DEPOSIT', v_bonus, v_bonus, 'Initial signup bonus');
    END IF;

    INSERT INTO portfolios (user_id)
    VALUES (NEW.user_id);
END$$

DROP TRIGGER IF EXISTS trg_users_before_delete$$
CREATE TRIGGER trg_users_before_delete
BEFORE DELETE ON users
FOR EACH ROW
BEGIN
    IF EXISTS (SELECT 1 FROM orders WHERE user_id = OLD.user_id LIMIT 1)
       OR EXISTS (SELECT 1 FROM trades WHERE buyer_user_id = OLD.user_id OR seller_user_id = OLD.user_id LIMIT 1)
       OR EXISTS (
           SELECT 1
             FROM wallet_transactions wt
             INNER JOIN wallets w ON w.wallet_id = wt.wallet_id
            WHERE w.user_id = OLD.user_id
            LIMIT 1
       ) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Cannot hard-delete user with order, trade, or wallet history; deactivate with is_active=0';
    END IF;
END$$

DROP TRIGGER IF EXISTS trg_wallets_before_update$$
CREATE TRIGGER trg_wallets_before_update
BEFORE UPDATE ON wallets
FOR EACH ROW
BEGIN
    IF NEW.balance < 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Wallet balance cannot be negative';
    END IF;
    IF NEW.reserved_balance < 0 OR NEW.reserved_balance > NEW.balance THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Wallet reserved_balance must be between 0 and balance';
    END IF;
END$$

DROP TRIGGER IF EXISTS trg_wallets_after_update$$
CREATE TRIGGER trg_wallets_after_update
AFTER UPDATE ON wallets
FOR EACH ROW
BEGIN
    INSERT INTO audit_log (table_name, record_id, action, old_json, new_json)
    VALUES (
        'wallets',
        NEW.wallet_id,
        'UPDATE',
        JSON_OBJECT('balance', OLD.balance, 'reserved_balance', OLD.reserved_balance),
        JSON_OBJECT('balance', NEW.balance, 'reserved_balance', NEW.reserved_balance)
    );
END$$

DROP TRIGGER IF EXISTS trg_stocks_after_update$$
CREATE TRIGGER trg_stocks_after_update
AFTER UPDATE ON stocks
FOR EACH ROW
BEGIN
    DECLARE v_threshold DECIMAL(10,4) DEFAULT 10.0000;
    DECLARE v_thresh_raw VARCHAR(255);
    DECLARE v_old_pct DECIMAL(12,4) DEFAULT 0.0000;
    DECLARE v_new_pct DECIMAL(12,4) DEFAULT 0.0000;

    IF NEW.prev_close > 0 AND NEW.current_price <> OLD.current_price THEN
        SELECT config_value INTO v_thresh_raw
          FROM app_config
         WHERE config_key = 'CIRCUIT_BREAKER_PCT'
         LIMIT 1;
        IF v_thresh_raw IS NOT NULL THEN
            SET v_threshold = CAST(v_thresh_raw AS DECIMAL(10,4));
        END IF;

        SET v_old_pct = ABS(OLD.current_price - OLD.prev_close) / OLD.prev_close * 100.0;
        SET v_new_pct = ABS(NEW.current_price - NEW.prev_close) / NEW.prev_close * 100.0;

        IF v_new_pct >= v_threshold AND v_old_pct < v_threshold THEN
            INSERT INTO market_events (stock_id, event_type, magnitude, details)
            VALUES (
                NEW.stock_id,
                'CIRCUIT_BREAKER',
                ROUND(v_new_pct, 4),
                CONCAT('Price moved ', ROUND(v_new_pct, 2), '% vs prev_close (threshold ', ROUND(v_threshold, 2), '%)')
            );
        END IF;
    END IF;
END$$

DELIMITER ;
