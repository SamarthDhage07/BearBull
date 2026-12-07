-- 005_procedures.sql
-- Stored procedures for user registration, wallet operations, candles, orders, trade settlement, and analytics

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

DROP PROCEDURE IF EXISTS sp_place_order$$
CREATE PROCEDURE sp_place_order(
    IN p_user_id BIGINT UNSIGNED,
    IN p_stock_id BIGINT UNSIGNED,
    IN p_side VARCHAR(8),
    IN p_order_type VARCHAR(8),
    IN p_tif VARCHAR(8),
    IN p_qty DECIMAL(18,4),
    IN p_limit_price DECIMAL(14,4),
    OUT p_order_id BIGINT UNSIGNED,
    OUT p_status VARCHAR(16),
    OUT p_message VARCHAR(255)
)
BEGIN
    DECLARE v_side VARCHAR(8);
    DECLARE v_type VARCHAR(8);
    DECLARE v_tif VARCHAR(8);
    DECLARE v_curr_price DECIMAL(14,4);
    DECLARE v_stock_active TINYINT(1);
    DECLARE v_wallet_id BIGINT UNSIGNED;
    DECLARE v_balance DECIMAL(18,4);
    DECLARE v_reserved_bal DECIMAL(18,4);
    DECLARE v_portfolio_id BIGINT UNSIGNED;
    DECLARE v_hold_qty DECIMAL(18,4) DEFAULT 0.0000;
    DECLARE v_hold_res DECIMAL(18,4) DEFAULT 0.0000;
    DECLARE v_buf DECIMAL(10,4) DEFAULT 1.0500;
    DECLARE v_buf_raw VARCHAR(255);
    DECLARE v_reserve_amt DECIMAL(18,4) DEFAULT 0.0000;
    DECLARE v_user_active TINYINT(1);
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    SET v_side = UPPER(TRIM(p_side));
    SET v_type = UPPER(TRIM(p_order_type));
    SET v_tif = COALESCE(NULLIF(UPPER(TRIM(p_tif)), ''), 'DAY');

    IF v_side NOT IN ('BUY', 'SELL') THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Invalid order side';
    END IF;
    IF v_type NOT IN ('MARKET', 'LIMIT') THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Invalid order type';
    END IF;
    IF v_tif NOT IN ('DAY', 'GTC', 'IOC') THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Invalid time in force';
    END IF;
    IF p_qty IS NULL OR p_qty <= 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Order quantity must be positive';
    END IF;

    START TRANSACTION;
    SELECT is_active INTO v_user_active FROM users WHERE user_id = p_user_id LIMIT 1;
    IF v_user_active IS NULL OR v_user_active = 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'User account is inactive or missing';
    END IF;

    SELECT current_price, is_active
      INTO v_curr_price, v_stock_active
      FROM stocks
     WHERE stock_id = p_stock_id
     LIMIT 1;
    IF v_curr_price IS NULL OR v_stock_active = 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Stock is inactive or does not exist';
    END IF;

    -- Consistent lock order: wallets -> holdings -> orders
    SELECT wallet_id, balance, reserved_balance
      INTO v_wallet_id, v_balance, v_reserved_bal
      FROM wallets
     WHERE user_id = p_user_id
     FOR UPDATE;

    IF v_wallet_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Wallet not found for user';
    END IF;

    IF v_side = 'BUY' THEN
        IF v_type = 'LIMIT' THEN
            IF p_limit_price IS NULL OR p_limit_price <= 0 THEN
                SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'LIMIT order requires positive limit_price';
            END IF;
            SET v_reserve_amt = ROUND(p_qty * p_limit_price, 4);
        ELSE
            SELECT config_value INTO v_buf_raw
              FROM app_config
             WHERE config_key = 'MARKET_ORDER_SLIPPAGE_BUFFER'
             LIMIT 1;
            IF v_buf_raw IS NOT NULL THEN
                SET v_buf = CAST(v_buf_raw AS DECIMAL(10,4));
            END IF;
            SET v_reserve_amt = ROUND(p_qty * v_curr_price * v_buf, 4);
        END IF;

        IF (v_balance - v_reserved_bal) < v_reserve_amt THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Insufficient available balance to place BUY order';
        END IF;

        UPDATE wallets
           SET reserved_balance = reserved_balance + v_reserve_amt
         WHERE wallet_id = v_wallet_id;

        INSERT INTO orders (
            user_id, stock_id, side, order_type, time_in_force,
            quantity, limit_price, status, reserved_amount
        )
        VALUES (
            p_user_id, p_stock_id, v_side, v_type, v_tif,
            p_qty, p_limit_price, 'PENDING', v_reserve_amt
        );
        SET p_order_id = LAST_INSERT_ID();

        INSERT INTO wallet_transactions (wallet_id, txn_type, amount, balance_after, order_id, description)
        VALUES (
            v_wallet_id, 'RESERVE', 0.0000, v_balance, p_order_id,
            CONCAT('Reserved ', v_reserve_amt, ' for BUY order #', p_order_id)
        );
    ELSE
        SELECT portfolio_id INTO v_portfolio_id FROM portfolios WHERE user_id = p_user_id LIMIT 1;
        IF v_portfolio_id IS NULL THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Portfolio not found for user';
        END IF;

        SELECT quantity, reserved_quantity
          INTO v_hold_qty, v_hold_res
          FROM holdings
         WHERE portfolio_id = v_portfolio_id
           AND stock_id = p_stock_id
         FOR UPDATE;

        IF v_hold_qty IS NULL OR (v_hold_qty - v_hold_res) < p_qty THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Insufficient available shares to place SELL order';
        END IF;

        UPDATE holdings
           SET reserved_quantity = reserved_quantity + p_qty
         WHERE portfolio_id = v_portfolio_id
           AND stock_id = p_stock_id;

        INSERT INTO orders (
            user_id, stock_id, side, order_type, time_in_force,
            quantity, limit_price, status, reserved_amount
        )
        VALUES (
            p_user_id, p_stock_id, v_side, v_type, v_tif,
            p_qty, p_limit_price, 'PENDING', p_qty
        );
        SET p_order_id = LAST_INSERT_ID();
    END IF;

    SET p_status = 'PENDING';
    SET p_message = 'Order placed';
    COMMIT;
END$$

DROP PROCEDURE IF EXISTS sp_cancel_order$$
CREATE PROCEDURE sp_cancel_order(
    IN p_user_id BIGINT UNSIGNED,
    IN p_order_id BIGINT UNSIGNED
)
BEGIN
    DECLARE v_owner_id BIGINT UNSIGNED;
    DECLARE v_stock_id BIGINT UNSIGNED;
    DECLARE v_side VARCHAR(8);
    DECLARE v_status VARCHAR(16);
    DECLARE v_reserved_amt DECIMAL(18,4);
    DECLARE v_qty DECIMAL(18,4);
    DECLARE v_filled DECIMAL(18,4);
    DECLARE v_wallet_id BIGINT UNSIGNED;
    DECLARE v_balance DECIMAL(18,4);
    DECLARE v_portfolio_id BIGINT UNSIGNED;
    DECLARE v_rel_qty DECIMAL(18,4);
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;
    SELECT user_id, stock_id, side
      INTO v_owner_id, v_stock_id, v_side
      FROM orders
     WHERE order_id = p_order_id
     LIMIT 1;

    IF v_owner_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Order not found';
    END IF;
    IF p_user_id IS NOT NULL AND v_owner_id <> p_user_id THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Not authorized to cancel this order';
    END IF;

    -- Consistent lock order: wallets -> holdings -> orders
    SELECT wallet_id, balance
      INTO v_wallet_id, v_balance
      FROM wallets
     WHERE user_id = v_owner_id
     FOR UPDATE;

    IF v_side = 'SELL' THEN
        SELECT portfolio_id INTO v_portfolio_id FROM portfolios WHERE user_id = v_owner_id LIMIT 1;
        SELECT quantity INTO v_rel_qty
          FROM holdings
         WHERE portfolio_id = v_portfolio_id AND stock_id = v_stock_id
         FOR UPDATE;
    END IF;

    SELECT status, reserved_amount, quantity, filled_quantity
      INTO v_status, v_reserved_amt, v_qty, v_filled
      FROM orders
     WHERE order_id = p_order_id
     FOR UPDATE;

    IF v_status NOT IN ('PENDING', 'PARTIAL') THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Only PENDING or PARTIAL orders can be cancelled';
    END IF;

    IF v_side = 'BUY' THEN
        IF v_reserved_amt > 0 THEN
            UPDATE wallets
               SET reserved_balance = GREATEST(0.0000, reserved_balance - v_reserved_amt)
             WHERE wallet_id = v_wallet_id;

            INSERT INTO wallet_transactions (wallet_id, txn_type, amount, balance_after, order_id, description)
            VALUES (
                v_wallet_id, 'RELEASE', 0.0000, v_balance, p_order_id,
                CONCAT('Released ', v_reserved_amt, ' on cancel of BUY order #', p_order_id)
            );
        END IF;
    ELSE
        SET v_rel_qty = LEAST(v_reserved_amt, GREATEST(0.0000, v_qty - v_filled));
        IF v_rel_qty > 0 THEN
            UPDATE holdings
               SET reserved_quantity = GREATEST(0.0000, reserved_quantity - v_rel_qty)
             WHERE portfolio_id = v_portfolio_id AND stock_id = v_stock_id;
        END IF;
    END IF;

    UPDATE orders
       SET status = 'CANCELLED',
           reserved_amount = 0.0000
     WHERE order_id = p_order_id;
    COMMIT;
END$$

DROP PROCEDURE IF EXISTS sp_reject_order$$
CREATE PROCEDURE sp_reject_order(
    IN p_order_id BIGINT UNSIGNED,
    IN p_reason VARCHAR(255)
)
BEGIN
    DECLARE v_owner_id BIGINT UNSIGNED;
    DECLARE v_stock_id BIGINT UNSIGNED;
    DECLARE v_side VARCHAR(8);
    DECLARE v_status VARCHAR(16);
    DECLARE v_reserved_amt DECIMAL(18,4);
    DECLARE v_qty DECIMAL(18,4);
    DECLARE v_filled DECIMAL(18,4);
    DECLARE v_wallet_id BIGINT UNSIGNED;
    DECLARE v_balance DECIMAL(18,4);
    DECLARE v_portfolio_id BIGINT UNSIGNED;
    DECLARE v_rel_qty DECIMAL(18,4);
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;
    SELECT user_id, stock_id, side
      INTO v_owner_id, v_stock_id, v_side
      FROM orders
     WHERE order_id = p_order_id
     LIMIT 1;

    IF v_owner_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Order not found';
    END IF;

    SELECT wallet_id, balance
      INTO v_wallet_id, v_balance
      FROM wallets
     WHERE user_id = v_owner_id
     FOR UPDATE;

    IF v_side = 'SELL' THEN
        SELECT portfolio_id INTO v_portfolio_id FROM portfolios WHERE user_id = v_owner_id LIMIT 1;
        SELECT quantity INTO v_rel_qty
          FROM holdings
         WHERE portfolio_id = v_portfolio_id AND stock_id = v_stock_id
         FOR UPDATE;
    END IF;

    SELECT status, reserved_amount, quantity, filled_quantity
      INTO v_status, v_reserved_amt, v_qty, v_filled
      FROM orders
     WHERE order_id = p_order_id
     FOR UPDATE;

    IF v_status NOT IN ('PENDING', 'PARTIAL') THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Only PENDING or PARTIAL orders can be rejected';
    END IF;

    IF v_side = 'BUY' THEN
        IF v_reserved_amt > 0 THEN
            UPDATE wallets
               SET reserved_balance = GREATEST(0.0000, reserved_balance - v_reserved_amt)
             WHERE wallet_id = v_wallet_id;

            INSERT INTO wallet_transactions (wallet_id, txn_type, amount, balance_after, order_id, description)
            VALUES (
                v_wallet_id, 'RELEASE', 0.0000, v_balance, p_order_id,
                CONCAT('Released ', v_reserved_amt, ' on reject of BUY order #', p_order_id)
            );
        END IF;
    ELSE
        SET v_rel_qty = LEAST(v_reserved_amt, GREATEST(0.0000, v_qty - v_filled));
        IF v_rel_qty > 0 THEN
            UPDATE holdings
               SET reserved_quantity = GREATEST(0.0000, reserved_quantity - v_rel_qty)
             WHERE portfolio_id = v_portfolio_id AND stock_id = v_stock_id;
        END IF;
    END IF;

    UPDATE orders
       SET status = 'REJECTED',
           reject_reason = COALESCE(p_reason, 'Rejected by engine/risk'),
           reserved_amount = 0.0000
     WHERE order_id = p_order_id;
    COMMIT;
END$$

DROP PROCEDURE IF EXISTS sp_execute_trade$$
CREATE PROCEDURE sp_execute_trade(
    IN p_buy_order_id BIGINT UNSIGNED,
    IN p_sell_order_id BIGINT UNSIGNED,
    IN p_price DECIMAL(14,4),
    IN p_qty DECIMAL(18,4),
    IN p_run_id BIGINT UNSIGNED,
    IN p_sim_ts_ns BIGINT
)
BEGIN
    DECLARE v_stock_id BIGINT UNSIGNED;
    DECLARE v_buy_stock_id BIGINT UNSIGNED;
    DECLARE v_sell_stock_id BIGINT UNSIGNED;
    DECLARE v_buyer_uid BIGINT UNSIGNED;
    DECLARE v_seller_uid BIGINT UNSIGNED;
    DECLARE v_buy_port_id BIGINT UNSIGNED;
    DECLARE v_sell_port_id BIGINT UNSIGNED;

    DECLARE v_buy_qty DECIMAL(18,4);
    DECLARE v_buy_filled DECIMAL(18,4);
    DECLARE v_buy_avg DECIMAL(14,4);
    DECLARE v_buy_status VARCHAR(16);
    DECLARE v_buy_res_amt DECIMAL(18,4);

    DECLARE v_sell_qty DECIMAL(18,4);
    DECLARE v_sell_filled DECIMAL(18,4);
    DECLARE v_sell_avg DECIMAL(14,4);
    DECLARE v_sell_status VARCHAR(16);
    DECLARE v_sell_res_amt DECIMAL(18,4);

    DECLARE v_buy_wallet_id BIGINT UNSIGNED;
    DECLARE v_buy_balance DECIMAL(18,4);
    DECLARE v_buy_reserved DECIMAL(18,4);
    DECLARE v_sell_wallet_id BIGINT UNSIGNED;
    DECLARE v_sell_balance DECIMAL(18,4);

    DECLARE v_hold_buy_qty DECIMAL(18,4) DEFAULT 0.0000;
    DECLARE v_hold_buy_avg DECIMAL(14,4) DEFAULT 0.0000;
    DECLARE v_hold_sell_qty DECIMAL(18,4) DEFAULT 0.0000;
    DECLARE v_hold_sell_res DECIMAL(18,4) DEFAULT 0.0000;
    DECLARE v_hold_sell_avg DECIMAL(14,4) DEFAULT 0.0000;

    DECLARE v_notional DECIMAL(18,4);
    DECLARE v_trade_id BIGINT UNSIGNED;
    DECLARE v_new_buy_filled DECIMAL(18,4);
    DECLARE v_new_buy_avg DECIMAL(14,4);
    DECLARE v_new_buy_status VARCHAR(16);
    DECLARE v_buy_rel DECIMAL(18,4);
    DECLARE v_new_buy_bal DECIMAL(18,4);

    DECLARE v_new_sell_filled DECIMAL(18,4);
    DECLARE v_new_sell_avg DECIMAL(14,4);
    DECLARE v_new_sell_status VARCHAR(16);
    DECLARE v_new_sell_bal DECIMAL(18,4);
    DECLARE v_realized_delta DECIMAL(18,4);

    DECLARE v_dummy_id BIGINT UNSIGNED;
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    IF p_buy_order_id IS NULL AND p_sell_order_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'At least one side order_id must be provided';
    END IF;
    IF p_price IS NULL OR p_price <= 0 OR p_qty IS NULL OR p_qty <= 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Trade price and quantity must be positive';
    END IF;

    SET v_notional = ROUND(p_price * p_qty, 4);

    START TRANSACTION;
    IF p_buy_order_id IS NOT NULL THEN
        SELECT user_id, stock_id INTO v_buyer_uid, v_buy_stock_id
          FROM orders WHERE order_id = p_buy_order_id LIMIT 1;
        IF v_buyer_uid IS NULL THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Buy order not found';
        END IF;
        SELECT portfolio_id INTO v_buy_port_id FROM portfolios WHERE user_id = v_buyer_uid LIMIT 1;
        INSERT IGNORE INTO holdings (portfolio_id, stock_id, quantity, reserved_quantity, avg_buy_price, realized_pnl)
        VALUES (v_buy_port_id, v_buy_stock_id, 0.0000, 0.0000, 0.0000, 0.0000);
    END IF;

    IF p_sell_order_id IS NOT NULL THEN
        SELECT user_id, stock_id INTO v_seller_uid, v_sell_stock_id
          FROM orders WHERE order_id = p_sell_order_id LIMIT 1;
        IF v_seller_uid IS NULL THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Sell order not found';
        END IF;
        SELECT portfolio_id INTO v_sell_port_id FROM portfolios WHERE user_id = v_seller_uid LIMIT 1;
    END IF;

    IF v_buy_stock_id IS NOT NULL AND v_sell_stock_id IS NOT NULL AND v_buy_stock_id <> v_sell_stock_id THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Buy and sell orders belong to different stocks';
    END IF;
    SET v_stock_id = COALESCE(v_buy_stock_id, v_sell_stock_id);

    -- 1. Lock wallets in deterministic user_id order
    IF v_buyer_uid IS NOT NULL AND v_seller_uid IS NOT NULL THEN
        IF v_buyer_uid < v_seller_uid THEN
            SELECT wallet_id, balance, reserved_balance INTO v_buy_wallet_id, v_buy_balance, v_buy_reserved
              FROM wallets WHERE user_id = v_buyer_uid FOR UPDATE;
            SELECT wallet_id, balance INTO v_sell_wallet_id, v_sell_balance
              FROM wallets WHERE user_id = v_seller_uid FOR UPDATE;
        ELSEIF v_seller_uid < v_buyer_uid THEN
            SELECT wallet_id, balance INTO v_sell_wallet_id, v_sell_balance
              FROM wallets WHERE user_id = v_seller_uid FOR UPDATE;
            SELECT wallet_id, balance, reserved_balance INTO v_buy_wallet_id, v_buy_balance, v_buy_reserved
              FROM wallets WHERE user_id = v_buyer_uid FOR UPDATE;
        ELSE
            SELECT wallet_id, balance, reserved_balance INTO v_buy_wallet_id, v_buy_balance, v_buy_reserved
              FROM wallets WHERE user_id = v_buyer_uid FOR UPDATE;
            SET v_sell_wallet_id = v_buy_wallet_id;
            SET v_sell_balance = v_buy_balance;
        END IF;
    ELSEIF v_buyer_uid IS NOT NULL THEN
        SELECT wallet_id, balance, reserved_balance INTO v_buy_wallet_id, v_buy_balance, v_buy_reserved
          FROM wallets WHERE user_id = v_buyer_uid FOR UPDATE;
    ELSE
        SELECT wallet_id, balance INTO v_sell_wallet_id, v_sell_balance
          FROM wallets WHERE user_id = v_seller_uid FOR UPDATE;
    END IF;

    -- 2. Lock holdings in deterministic portfolio_id order
    IF v_buy_port_id IS NOT NULL AND v_sell_port_id IS NOT NULL THEN
        IF v_buy_port_id < v_sell_port_id THEN
            SELECT quantity, avg_buy_price INTO v_hold_buy_qty, v_hold_buy_avg
              FROM holdings WHERE portfolio_id = v_buy_port_id AND stock_id = v_stock_id FOR UPDATE;
            SELECT quantity, reserved_quantity, avg_buy_price INTO v_hold_sell_qty, v_hold_sell_res, v_hold_sell_avg
              FROM holdings WHERE portfolio_id = v_sell_port_id AND stock_id = v_stock_id FOR UPDATE;
        ELSEIF v_sell_port_id < v_buy_port_id THEN
            SELECT quantity, reserved_quantity, avg_buy_price INTO v_hold_sell_qty, v_hold_sell_res, v_hold_sell_avg
              FROM holdings WHERE portfolio_id = v_sell_port_id AND stock_id = v_stock_id FOR UPDATE;
            SELECT quantity, avg_buy_price INTO v_hold_buy_qty, v_hold_buy_avg
              FROM holdings WHERE portfolio_id = v_buy_port_id AND stock_id = v_stock_id FOR UPDATE;
        ELSE
            SELECT quantity, reserved_quantity, avg_buy_price INTO v_hold_sell_qty, v_hold_sell_res, v_hold_sell_avg
              FROM holdings WHERE portfolio_id = v_buy_port_id AND stock_id = v_stock_id FOR UPDATE;
            SET v_hold_buy_qty = v_hold_sell_qty;
            SET v_hold_buy_avg = v_hold_sell_avg;
        END IF;
    ELSEIF v_buy_port_id IS NOT NULL THEN
        SELECT quantity, avg_buy_price INTO v_hold_buy_qty, v_hold_buy_avg
          FROM holdings WHERE portfolio_id = v_buy_port_id AND stock_id = v_stock_id FOR UPDATE;
    ELSE
        SELECT quantity, reserved_quantity, avg_buy_price INTO v_hold_sell_qty, v_hold_sell_res, v_hold_sell_avg
          FROM holdings WHERE portfolio_id = v_sell_port_id AND stock_id = v_stock_id FOR UPDATE;
    END IF;

    -- 3. Lock orders in deterministic order_id order
    IF p_buy_order_id IS NOT NULL AND p_sell_order_id IS NOT NULL THEN
        IF p_buy_order_id < p_sell_order_id THEN
            SELECT quantity, filled_quantity, avg_fill_price, status, reserved_amount
              INTO v_buy_qty, v_buy_filled, v_buy_avg, v_buy_status, v_buy_res_amt
              FROM orders WHERE order_id = p_buy_order_id FOR UPDATE;
            SELECT quantity, filled_quantity, avg_fill_price, status, reserved_amount
              INTO v_sell_qty, v_sell_filled, v_sell_avg, v_sell_status, v_sell_res_amt
              FROM orders WHERE order_id = p_sell_order_id FOR UPDATE;
        ELSE
            SELECT quantity, filled_quantity, avg_fill_price, status, reserved_amount
              INTO v_sell_qty, v_sell_filled, v_sell_avg, v_sell_status, v_sell_res_amt
              FROM orders WHERE order_id = p_sell_order_id FOR UPDATE;
            SELECT quantity, filled_quantity, avg_fill_price, status, reserved_amount
              INTO v_buy_qty, v_buy_filled, v_buy_avg, v_buy_status, v_buy_res_amt
              FROM orders WHERE order_id = p_buy_order_id FOR UPDATE;
        END IF;
    ELSEIF p_buy_order_id IS NOT NULL THEN
        SELECT quantity, filled_quantity, avg_fill_price, status, reserved_amount
          INTO v_buy_qty, v_buy_filled, v_buy_avg, v_buy_status, v_buy_res_amt
          FROM orders WHERE order_id = p_buy_order_id FOR UPDATE;
    ELSE
        SELECT quantity, filled_quantity, avg_fill_price, status, reserved_amount
          INTO v_sell_qty, v_sell_filled, v_sell_avg, v_sell_status, v_sell_res_amt
          FROM orders WHERE order_id = p_sell_order_id FOR UPDATE;
    END IF;

    -- Validate order fillability
    IF p_buy_order_id IS NOT NULL THEN
        IF v_buy_status NOT IN ('PENDING', 'PARTIAL') OR (v_buy_qty - v_buy_filled) < p_qty THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Buy order not fillable for requested quantity';
        END IF;
        IF v_buy_balance < v_notional THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Buyer wallet balance insufficient at settlement';
        END IF;
    END IF;

    IF p_sell_order_id IS NOT NULL THEN
        IF v_sell_status NOT IN ('PENDING', 'PARTIAL') OR (v_sell_qty - v_sell_filled) < p_qty THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Sell order not fillable for requested quantity';
        END IF;
        IF v_hold_sell_qty < p_qty THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Seller holdings insufficient at settlement';
        END IF;
    END IF;

    -- Record trade (trg_trades_after_insert updates stock current_price and candles)
    INSERT INTO trades (
        stock_id, run_id, buy_order_id, sell_order_id,
        buyer_user_id, seller_user_id, price, quantity, sim_ts_ns
    )
    VALUES (
        v_stock_id, p_run_id, p_buy_order_id, p_sell_order_id,
        v_buyer_uid, v_seller_uid, p_price, p_qty, p_sim_ts_ns
    );
    SET v_trade_id = LAST_INSERT_ID();

    -- Settle BUY side
    IF p_buy_order_id IS NOT NULL THEN
        SET v_new_buy_filled = v_buy_filled + p_qty;
        SET v_new_buy_avg = fn_new_avg_price(v_buy_filled, COALESCE(v_buy_avg, 0), p_qty, p_price);
        SET v_new_buy_status = IF(v_new_buy_filled >= v_buy_qty, 'FILLED', 'PARTIAL');

        IF v_new_buy_status = 'FILLED' THEN
            SET v_buy_rel = v_buy_res_amt;
        ELSE
            SET v_buy_rel = LEAST(v_buy_res_amt, ROUND(v_buy_res_amt * (p_qty / (v_buy_qty - v_buy_filled)), 4));
        END IF;

        SET v_new_buy_bal = v_buy_balance - v_notional;
        UPDATE wallets
           SET balance = v_new_buy_bal,
               reserved_balance = LEAST(v_new_buy_bal, GREATEST(0.0000, reserved_balance - v_buy_rel))
         WHERE wallet_id = v_buy_wallet_id;

        INSERT INTO wallet_transactions (wallet_id, txn_type, amount, balance_after, order_id, trade_id, description)
        VALUES (
            v_buy_wallet_id, 'BUY_DEBIT', -v_notional, v_new_buy_bal, p_buy_order_id, v_trade_id,
            CONCAT('Bought ', p_qty, ' @ ', p_price)
        );

        UPDATE holdings
           SET avg_buy_price = fn_new_avg_price(v_hold_buy_qty, v_hold_buy_avg, p_qty, p_price),
               quantity = v_hold_buy_qty + p_qty
         WHERE portfolio_id = v_buy_port_id AND stock_id = v_stock_id;

        UPDATE orders
           SET filled_quantity = v_new_buy_filled,
               avg_fill_price = v_new_buy_avg,
               reserved_amount = v_buy_res_amt - v_buy_rel,
               status = v_new_buy_status
         WHERE order_id = p_buy_order_id;
    END IF;

    -- Settle SELL side (refresh wallet/holding if self-trade)
    IF p_sell_order_id IS NOT NULL THEN
        IF v_buyer_uid IS NOT NULL AND v_buyer_uid = v_seller_uid THEN
            SELECT balance INTO v_sell_balance FROM wallets WHERE wallet_id = v_sell_wallet_id;
            SELECT quantity, reserved_quantity, avg_buy_price
              INTO v_hold_sell_qty, v_hold_sell_res, v_hold_sell_avg
              FROM holdings WHERE portfolio_id = v_sell_port_id AND stock_id = v_stock_id;
        END IF;

        SET v_new_sell_filled = v_sell_filled + p_qty;
        SET v_new_sell_avg = fn_new_avg_price(v_sell_filled, COALESCE(v_sell_avg, 0), p_qty, p_price);
        SET v_new_sell_status = IF(v_new_sell_filled >= v_sell_qty, 'FILLED', 'PARTIAL');
        SET v_realized_delta = ROUND((p_price - v_hold_sell_avg) * p_qty, 4);

        UPDATE holdings
           SET quantity = v_hold_sell_qty - p_qty,
               reserved_quantity = GREATEST(0.0000, v_hold_sell_res - p_qty),
               realized_pnl = realized_pnl + v_realized_delta
         WHERE portfolio_id = v_sell_port_id AND stock_id = v_stock_id;

        SET v_new_sell_bal = v_sell_balance + v_notional;
        UPDATE wallets
           SET balance = v_new_sell_bal
         WHERE wallet_id = v_sell_wallet_id;

        INSERT INTO wallet_transactions (wallet_id, txn_type, amount, balance_after, order_id, trade_id, description)
        VALUES (
            v_sell_wallet_id, 'SELL_CREDIT', v_notional, v_new_sell_bal, p_sell_order_id, v_trade_id,
            CONCAT('Sold ', p_qty, ' @ ', p_price)
        );

        UPDATE orders
           SET filled_quantity = v_new_sell_filled,
               avg_fill_price = v_new_sell_avg,
               reserved_amount = IF(v_new_sell_status = 'FILLED', 0.0000, GREATEST(0.0000, v_sell_res_amt - p_qty)),
               status = v_new_sell_status
         WHERE order_id = p_sell_order_id;
    END IF;

    COMMIT;
END$$

DROP PROCEDURE IF EXISTS sp_execute_market_fill$$
CREATE PROCEDURE sp_execute_market_fill(IN p_order_id BIGINT UNSIGNED)
BEGIN
    DECLARE v_stock_id BIGINT UNSIGNED;
    DECLARE v_side VARCHAR(8);
    DECLARE v_qty DECIMAL(18,4);
    DECLARE v_filled DECIMAL(18,4);
    DECLARE v_status VARCHAR(16);
    DECLARE v_curr_price DECIMAL(14,4);
    DECLARE v_rem DECIMAL(18,4);

    SELECT stock_id, side, quantity, filled_quantity, status
      INTO v_stock_id, v_side, v_qty, v_filled, v_status
      FROM orders
     WHERE order_id = p_order_id
     LIMIT 1;

    IF v_stock_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Order not found for market fill';
    END IF;
    IF v_status NOT IN ('PENDING', 'PARTIAL') THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Order is not open';
    END IF;

    SELECT current_price INTO v_curr_price FROM stocks WHERE stock_id = v_stock_id LIMIT 1;
    SET v_rem = v_qty - v_filled;

    IF v_side = 'BUY' THEN
        CALL sp_execute_trade(p_order_id, NULL, v_curr_price, v_rem, NULL, NULL);
    ELSE
        CALL sp_execute_trade(NULL, p_order_id, v_curr_price, v_rem, NULL, NULL);
    END IF;
END$$

DROP PROCEDURE IF EXISTS sp_portfolio_report$$
CREATE PROCEDURE sp_portfolio_report(IN p_user_id BIGINT UNSIGNED)
BEGIN
    SELECT * FROM v_user_portfolio_summary WHERE user_id = p_user_id;
    SELECT * FROM v_portfolio_holdings WHERE user_id = p_user_id ORDER BY market_value DESC;
    SELECT
        sector_name,
        ROUND(SUM(market_value), 4) AS sector_value
      FROM v_portfolio_holdings
     WHERE user_id = p_user_id
     GROUP BY sector_name
     ORDER BY sector_value DESC;
END$$

DROP PROCEDURE IF EXISTS sp_refresh_agent_leaderboard$$
CREATE PROCEDURE sp_refresh_agent_leaderboard(IN p_run_id BIGINT UNSIGNED)
BEGIN
    DECLARE v_done INT DEFAULT 0;
    DECLARE v_agent_id BIGINT UNSIGNED;
    DECLARE v_cash DECIMAL(18,4);
    DECLARE v_inv DECIMAL(18,4);
    DECLARE v_equity DECIMAL(18,4);
    DECLARE v_real DECIMAL(18,4);
    DECLARE v_unreal DECIMAL(18,4);
    DECLARE v_final_ts BIGINT;

    DECLARE cur_agents CURSOR FOR
        SELECT a.agent_id,
               COALESCE(s.cash, 100000.0000),
               COALESCE(s.inventory, 0.0000),
               COALESCE(s.equity, 100000.0000),
               COALESCE(s.realized_pnl, 0.0000),
               COALESCE(s.unrealized_pnl, 0.0000)
          FROM agents a
          LEFT JOIN agent_pnl_snapshots s
            ON s.agent_id = a.agent_id
           AND s.run_id = p_run_id
           AND s.sim_ts_ns = (
               SELECT MAX(s2.sim_ts_ns)
                 FROM agent_pnl_snapshots s2
                WHERE s2.run_id = p_run_id AND s2.agent_id = a.agent_id
           )
         WHERE a.run_id = p_run_id
         ORDER BY COALESCE(s.equity, 100000.0000) DESC;

    DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = 1;
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    SELECT COALESCE(MAX(sim_ts_ns), 0) + 1000000
      INTO v_final_ts
      FROM agent_pnl_snapshots
     WHERE run_id = p_run_id;

    START TRANSACTION;
    OPEN cur_agents;
    read_loop: LOOP
        FETCH cur_agents INTO v_agent_id, v_cash, v_inv, v_equity, v_real, v_unreal;
        IF v_done = 1 THEN
            LEAVE read_loop;
        END IF;

        INSERT INTO agent_pnl_snapshots (
            run_id, agent_id, sim_ts_ns, cash, inventory, equity, realized_pnl, unrealized_pnl
        )
        VALUES (
            p_run_id, v_agent_id, v_final_ts, v_cash, v_inv, v_equity, v_real, v_unreal
        );
    END LOOP;
    CLOSE cur_agents;
    COMMIT;

    SELECT * FROM v_leaderboard_agents WHERE run_id = p_run_id ORDER BY rank_pos ASC;
END$$

DROP PROCEDURE IF EXISTS sp_stock_analytics$$
CREATE PROCEDURE sp_stock_analytics(
    IN p_stock_id BIGINT UNSIGNED,
    IN p_from_ts DATETIME(6),
    IN p_to_ts DATETIME(6),
    IN p_interval_type VARCHAR(8)
)
BEGIN
    DECLARE v_iv VARCHAR(8);
    SET v_iv = COALESCE(NULLIF(UPPER(TRIM(p_interval_type)), ''), '1D');

    WITH ordered_candles AS (
        SELECT
            bucket_start,
            open,
            high,
            low,
            close,
            volume,
            trade_count,
            LAG(close) OVER (ORDER BY bucket_start ASC) AS prev_close_bar,
            AVG(close) OVER (
                ORDER BY bucket_start ASC
                ROWS BETWEEN 4 PRECEDING AND CURRENT ROW
            ) AS sma_5,
            AVG(close) OVER (
                ORDER BY bucket_start ASC
                ROWS BETWEEN 19 PRECEDING AND CURRENT ROW
            ) AS sma_20
        FROM stock_price_history
        WHERE stock_id = p_stock_id
          AND interval_type = v_iv
          AND (p_from_ts IS NULL OR bucket_start >= p_from_ts)
          AND (p_to_ts IS NULL OR bucket_start <= p_to_ts)
    ),
    with_returns AS (
        SELECT
            bucket_start,
            open,
            high,
            low,
            close,
            volume,
            trade_count,
            ROUND(sma_5, 4) AS sma_5,
            ROUND(sma_20, 4) AS sma_20,
            CASE
                WHEN prev_close_bar IS NOT NULL AND prev_close_bar > 0
                THEN ROUND((close - prev_close_bar) / prev_close_bar, 6)
                ELSE 0.000000
            END AS period_return
        FROM ordered_candles
    )
    SELECT
        bucket_start,
        open,
        high,
        low,
        close,
        volume,
        trade_count,
        sma_5,
        sma_20,
        ROUND(period_return * 100.0, 4) AS return_pct,
        ROUND(
            COALESCE(
                STDDEV_SAMP(period_return) OVER (
                    ORDER BY bucket_start ASC
                    ROWS BETWEEN 19 PRECEDING AND CURRENT ROW
                ),
                0.0
            ) * 100.0,
            4
        ) AS rolling_volatility_pct
    FROM with_returns
    ORDER BY bucket_start ASC;
END$$

DROP PROCEDURE IF EXISTS sp_declare_dividend$$
CREATE PROCEDURE sp_declare_dividend(
    IN p_stock_id BIGINT UNSIGNED,
    IN p_amount_per_share DECIMAL(14,4),
    OUT p_dividend_id BIGINT UNSIGNED
)
BEGIN
    DECLARE v_exists INT DEFAULT 0;
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    IF p_amount_per_share IS NULL OR p_amount_per_share <= 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Dividend amount_per_share must be positive';
    END IF;

    SELECT COUNT(*) INTO v_exists FROM stocks WHERE stock_id = p_stock_id AND is_active = 1;
    IF v_exists = 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Active stock not found for dividend';
    END IF;

    START TRANSACTION;
    INSERT INTO dividends (stock_id, amount_per_share, declared_on, status)
    VALUES (p_stock_id, p_amount_per_share, UTC_DATE(), 'DECLARED');
    SET p_dividend_id = LAST_INSERT_ID();
    COMMIT;
END$$

DROP PROCEDURE IF EXISTS sp_pay_dividend$$
CREATE PROCEDURE sp_pay_dividend(IN p_dividend_id BIGINT UNSIGNED)
BEGIN
    DECLARE v_done INT DEFAULT 0;
    DECLARE v_stock_id BIGINT UNSIGNED;
    DECLARE v_amt_per_share DECIMAL(14,4);
    DECLARE v_status VARCHAR(16);
    DECLARE v_wallet_id BIGINT UNSIGNED;
    DECLARE v_qty DECIMAL(18,4);
    DECLARE v_balance DECIMAL(18,4);
    DECLARE v_payout DECIMAL(18,4);
    DECLARE v_new_balance DECIMAL(18,4);
    DECLARE v_holders_paid INT UNSIGNED DEFAULT 0;
    DECLARE v_total_paid DECIMAL(18,4) DEFAULT 0.0000;

    DECLARE cur_holders CURSOR FOR
        SELECT w.wallet_id, h.quantity
          FROM holdings h
          INNER JOIN portfolios p ON p.portfolio_id = h.portfolio_id
          INNER JOIN wallets w ON w.user_id = p.user_id
         WHERE h.stock_id = v_stock_id
           AND h.quantity > 0
         ORDER BY w.wallet_id ASC;

    DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = 1;
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;
    SELECT stock_id, amount_per_share, status
      INTO v_stock_id, v_amt_per_share, v_status
      FROM dividends
     WHERE dividend_id = p_dividend_id
     FOR UPDATE;

    IF v_stock_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Dividend record not found';
    END IF;
    IF v_status <> 'DECLARED' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Dividend has already been paid';
    END IF;

    OPEN cur_holders;
    pay_loop: LOOP
        FETCH cur_holders INTO v_wallet_id, v_qty;
        IF v_done = 1 THEN
            LEAVE pay_loop;
        END IF;

        SET v_payout = ROUND(v_qty * v_amt_per_share, 4);
        IF v_payout > 0 THEN
            SELECT balance INTO v_balance FROM wallets WHERE wallet_id = v_wallet_id FOR UPDATE;
            SET v_new_balance = v_balance + v_payout;

            UPDATE wallets
               SET balance = v_new_balance
             WHERE wallet_id = v_wallet_id;

            INSERT INTO wallet_transactions (wallet_id, txn_type, amount, balance_after, description)
            VALUES (
                v_wallet_id, 'DIVIDEND', v_payout, v_new_balance,
                CONCAT('Dividend #', p_dividend_id, ' payout for ', v_qty, ' shares')
            );

            INSERT INTO audit_log (table_name, record_id, action, old_json, new_json)
            VALUES (
                'dividends', p_dividend_id, 'UPDATE',
                JSON_OBJECT('wallet_id', v_wallet_id, 'balance_before', v_balance),
                JSON_OBJECT('wallet_id', v_wallet_id, 'payout', v_payout, 'balance_after', v_new_balance)
            );

            SET v_holders_paid = v_holders_paid + 1;
            SET v_total_paid = v_total_paid + v_payout;
        END IF;
    END LOOP;
    CLOSE cur_holders;

    UPDATE dividends
       SET status = 'PAID',
           paid_on = UTC_DATE()
     WHERE dividend_id = p_dividend_id;
    COMMIT;

    SELECT p_dividend_id AS dividend_id, v_holders_paid AS holders_paid, v_total_paid AS total_paid;
END$$

DROP PROCEDURE IF EXISTS sp_end_of_day$$
CREATE PROCEDURE sp_end_of_day()
BEGIN
    DECLARE v_done INT DEFAULT 0;
    DECLARE v_order_id BIGINT UNSIGNED;
    DECLARE v_user_id BIGINT UNSIGNED;
    DECLARE v_stock_id BIGINT UNSIGNED;
    DECLARE v_side VARCHAR(8);
    DECLARE v_res_amt DECIMAL(18,4);
    DECLARE v_qty DECIMAL(18,4);
    DECLARE v_filled DECIMAL(18,4);
    DECLARE v_wallet_id BIGINT UNSIGNED;
    DECLARE v_balance DECIMAL(18,4);
    DECLARE v_port_id BIGINT UNSIGNED;
    DECLARE v_rel_qty DECIMAL(18,4);

    DECLARE v_snap_port_id BIGINT UNSIGNED;
    DECLARE v_snap_uid BIGINT UNSIGNED;
    DECLARE v_cash_val DECIMAL(18,4);
    DECLARE v_total_val DECIMAL(18,4);
    DECLARE v_hold_val DECIMAL(18,4);
    DECLARE v_expired_count INT UNSIGNED DEFAULT 0;
    DECLARE v_snapshots_count INT UNSIGNED DEFAULT 0;

    DECLARE cur_day_orders CURSOR FOR
        SELECT order_id, user_id, stock_id, side, reserved_amount, quantity, filled_quantity
          FROM orders
         WHERE status IN ('PENDING', 'PARTIAL')
           AND time_in_force = 'DAY'
         ORDER BY order_id ASC;

    DECLARE cur_portfolios CURSOR FOR
        SELECT p.portfolio_id, p.user_id
          FROM portfolios p
          INNER JOIN users u ON u.user_id = p.user_id
         WHERE u.role <> 'AGENT'
         ORDER BY p.portfolio_id ASC;

    DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = 1;
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    -- Cursor 1: Expire open DAY orders and release reservations
    SET v_done = 0;
    OPEN cur_day_orders;
    exp_loop: LOOP
        FETCH cur_day_orders INTO v_order_id, v_user_id, v_stock_id, v_side, v_res_amt, v_qty, v_filled;
        IF v_done = 1 THEN
            LEAVE exp_loop;
        END IF;

        SELECT wallet_id, balance INTO v_wallet_id, v_balance
          FROM wallets WHERE user_id = v_user_id FOR UPDATE;

        IF v_side = 'BUY' AND v_res_amt > 0 THEN
            UPDATE wallets
               SET reserved_balance = GREATEST(0.0000, reserved_balance - v_res_amt)
             WHERE wallet_id = v_wallet_id;

            INSERT INTO wallet_transactions (wallet_id, txn_type, amount, balance_after, order_id, description)
            VALUES (
                v_wallet_id, 'RELEASE', 0.0000, v_balance, v_order_id,
                CONCAT('EOD expiry release for DAY order #', v_order_id)
            );
        ELSEIF v_side = 'SELL' THEN
            SELECT portfolio_id INTO v_port_id FROM portfolios WHERE user_id = v_user_id LIMIT 1;
            SET v_rel_qty = LEAST(v_res_amt, GREATEST(0.0000, v_qty - v_filled));
            IF v_rel_qty > 0 THEN
                UPDATE holdings
                   SET reserved_quantity = GREATEST(0.0000, reserved_quantity - v_rel_qty)
                 WHERE portfolio_id = v_port_id AND stock_id = v_stock_id;
            END IF;
        END IF;

        UPDATE orders
           SET status = 'CANCELLED',
               reject_reason = 'Expired at End of Day',
               reserved_amount = 0.0000
         WHERE order_id = v_order_id;

        SET v_expired_count = v_expired_count + 1;
    END LOOP;
    CLOSE cur_day_orders;

    -- Roll daily OHLCV counters on stocks
    UPDATE stocks
       SET prev_close = current_price,
           day_open = current_price,
           day_high = current_price,
           day_low = current_price,
           day_volume = 0.0000;

    -- Cursor 2: Take daily portfolio snapshots using fn_portfolio_value
    SET v_done = 0;
    OPEN cur_portfolios;
    snap_loop: LOOP
        FETCH cur_portfolios INTO v_snap_port_id, v_snap_uid;
        IF v_done = 1 THEN
            LEAVE snap_loop;
        END IF;

        SELECT COALESCE(balance, 0.0000) INTO v_cash_val
          FROM wallets WHERE user_id = v_snap_uid LIMIT 1;
        SET v_total_val = fn_portfolio_value(v_snap_uid);
        SET v_hold_val = GREATEST(0.0000, v_total_val - v_cash_val);

        INSERT INTO portfolio_snapshots (portfolio_id, snapshot_date, cash_value, holdings_value, total_value)
        VALUES (v_snap_port_id, UTC_DATE(), v_cash_val, v_hold_val, v_total_val)
        ON DUPLICATE KEY UPDATE
            cash_value = VALUES(cash_value),
            holdings_value = VALUES(holdings_value),
            total_value = VALUES(total_value);

        SET v_snapshots_count = v_snapshots_count + 1;
    END LOOP;
    CLOSE cur_portfolios;

    COMMIT;

    SELECT UTC_DATE() AS eod_date, v_expired_count AS expired_day_orders, v_snapshots_count AS snapshots_taken;
END$$

DELIMITER ;
