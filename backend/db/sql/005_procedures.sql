-- 005_procedures.sql
-- Stored procedures for user registration, wallet operations, candles, trading, and analytics

DELIMITER $$

DROP PROCEDURE IF EXISTS sp_register_user$$
CREATE PROCEDURE sp_register_user(
    IN p_username VARCHAR(64),
    IN p_email VARCHAR(255),
    IN p_password_hash VARCHAR(255),
    IN p_role VARCHAR(16),
    OUT p_user_id BIGINT UNSIGNED
)
BEGIN
    DECLARE v_role VARCHAR(16);
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    IF p_username IS NULL OR CHAR_LENGTH(TRIM(p_username)) < 2 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Username must be at least 2 characters';
    END IF;
    IF p_email IS NULL OR LOCATE('@', p_email) = 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Valid email address is required';
    END IF;
    IF p_password_hash IS NULL OR CHAR_LENGTH(p_password_hash) = 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Password hash is required';
    END IF;

    SET v_role = COALESCE(NULLIF(UPPER(TRIM(p_role)), ''), 'TRADER');
    IF v_role NOT IN ('TRADER', 'ADMIN', 'AGENT') THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Invalid user role';
    END IF;

    START TRANSACTION;
    INSERT INTO users (username, email, password_hash, role, is_active)
    VALUES (TRIM(p_username), LOWER(TRIM(p_email)), p_password_hash, v_role, 1);
    SET p_user_id = LAST_INSERT_ID();
    COMMIT;
END$$

DROP PROCEDURE IF EXISTS sp_wallet_deposit$$
CREATE PROCEDURE sp_wallet_deposit(
    IN p_user_id BIGINT UNSIGNED,
    IN p_amount DECIMAL(18,4),
    IN p_description VARCHAR(255)
)
BEGIN
    DECLARE v_wallet_id BIGINT UNSIGNED;
    DECLARE v_balance DECIMAL(18,4);
    DECLARE v_new_balance DECIMAL(18,4);
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    IF p_amount IS NULL OR p_amount <= 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Deposit amount must be positive';
    END IF;

    START TRANSACTION;
    SELECT wallet_id, balance
      INTO v_wallet_id, v_balance
      FROM wallets
     WHERE user_id = p_user_id
     FOR UPDATE;

    IF v_wallet_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Wallet not found for user';
    END IF;

    SET v_new_balance = v_balance + p_amount;
    UPDATE wallets
       SET balance = v_new_balance
     WHERE wallet_id = v_wallet_id;

    INSERT INTO wallet_transactions (wallet_id, txn_type, amount, balance_after, description)
    VALUES (v_wallet_id, 'DEPOSIT', p_amount, v_new_balance, COALESCE(p_description, 'Cash deposit'));
    COMMIT;
END$$

DROP PROCEDURE IF EXISTS sp_wallet_withdraw$$
CREATE PROCEDURE sp_wallet_withdraw(
    IN p_user_id BIGINT UNSIGNED,
    IN p_amount DECIMAL(18,4),
    IN p_description VARCHAR(255)
)
BEGIN
    DECLARE v_wallet_id BIGINT UNSIGNED;
    DECLARE v_balance DECIMAL(18,4);
    DECLARE v_reserved DECIMAL(18,4);
    DECLARE v_new_balance DECIMAL(18,4);
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    IF p_amount IS NULL OR p_amount <= 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Withdrawal amount must be positive';
    END IF;

    START TRANSACTION;
    SELECT wallet_id, balance, reserved_balance
      INTO v_wallet_id, v_balance, v_reserved
      FROM wallets
     WHERE user_id = p_user_id
     FOR UPDATE;

    IF v_wallet_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Wallet not found for user';
    END IF;

    IF (v_balance - v_reserved) < p_amount THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Insufficient available balance for withdrawal';
    END IF;

    SET v_new_balance = v_balance - p_amount;
    UPDATE wallets
       SET balance = v_new_balance
     WHERE wallet_id = v_wallet_id;

    INSERT INTO wallet_transactions (wallet_id, txn_type, amount, balance_after, description)
    VALUES (v_wallet_id, 'WITHDRAWAL', -p_amount, v_new_balance, COALESCE(p_description, 'Cash withdrawal'));
    COMMIT;
END$$

DROP PROCEDURE IF EXISTS sp_upsert_candle$$
CREATE PROCEDURE sp_upsert_candle(
    IN p_stock_id BIGINT UNSIGNED,
    IN p_run_id BIGINT UNSIGNED,
    IN p_interval_type VARCHAR(8),
    IN p_bucket_start DATETIME(6),
    IN p_sim_ts_ns BIGINT,
    IN p_open DECIMAL(14,4),
    IN p_high DECIMAL(14,4),
    IN p_low DECIMAL(14,4),
    IN p_close DECIMAL(14,4),
    IN p_volume DECIMAL(18,4),
    IN p_trade_count INT UNSIGNED
)
BEGIN
    INSERT INTO stock_price_history (
        stock_id, run_id, interval_type, bucket_start, sim_ts_ns,
        open, high, low, close, volume, trade_count
    )
    VALUES (
        p_stock_id, p_run_id, p_interval_type, p_bucket_start, p_sim_ts_ns,
        p_open, p_high, p_low, p_close, COALESCE(p_volume, 0.0000), COALESCE(p_trade_count, 0)
    )
    ON DUPLICATE KEY UPDATE
        high = GREATEST(high, VALUES(high)),
        low = LEAST(low, VALUES(low)),
        close = VALUES(close),
        volume = volume + VALUES(volume),
        trade_count = trade_count + VALUES(trade_count),
        sim_ts_ns = COALESCE(VALUES(sim_ts_ns), sim_ts_ns);
END$$

DROP PROCEDURE IF EXISTS sp_record_price_tick$$
CREATE PROCEDURE sp_record_price_tick(
    IN p_stock_id BIGINT UNSIGNED,
    IN p_run_id BIGINT UNSIGNED,
    IN p_price DECIMAL(14,4),
    IN p_qty DECIMAL(18,4),
    IN p_executed_at DATETIME(6),
    IN p_sim_ts_ns BIGINT
)
BEGIN
    DECLARE v_ts DATETIME(6);
    DECLARE v_bucket_1m DATETIME(6);
    DECLARE v_bucket_1d DATETIME(6);
    DECLARE v_vol DECIMAL(18,4);
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    IF p_price IS NULL OR p_price <= 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Tick price must be positive';
    END IF;

    SET v_ts = COALESCE(p_executed_at, UTC_TIMESTAMP(6));
    SET v_bucket_1m = STR_TO_DATE(DATE_FORMAT(v_ts, '%Y-%m-%d %H:%i:00'), '%Y-%m-%d %H:%i:%s');
    SET v_bucket_1d = CAST(DATE(v_ts) AS DATETIME(6));
    SET v_vol = COALESCE(p_qty, 0.0000);

    START TRANSACTION;
    UPDATE stocks
       SET current_price = p_price,
           day_high = GREATEST(day_high, p_price),
           day_low = LEAST(day_low, p_price),
           day_volume = day_volume + v_vol
     WHERE stock_id = p_stock_id;

    CALL sp_upsert_candle(p_stock_id, p_run_id, '1M', v_bucket_1m, p_sim_ts_ns, p_price, p_price, p_price, p_price, v_vol, 1);
    CALL sp_upsert_candle(p_stock_id, p_run_id, '1D', v_bucket_1d, p_sim_ts_ns, p_price, p_price, p_price, p_price, v_vol, 1);
    COMMIT;
END$$

DELIMITER ;
