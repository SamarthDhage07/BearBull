-- 005_procedures.sql
-- Stored procedures for user registration, wallet operations, trading, and analytics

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

DELIMITER ;
