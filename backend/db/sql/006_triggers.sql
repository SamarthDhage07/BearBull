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

DROP TRIGGER IF EXISTS trg_orders_before_insert$$
CREATE TRIGGER trg_orders_before_insert
BEFORE INSERT ON orders
FOR EACH ROW
BEGIN
    DECLARE v_tick_size DECIMAL(14,4);
    DECLARE v_lot_size INT UNSIGNED;
    DECLARE v_active TINYINT(1);

    IF NEW.quantity IS NULL OR NEW.quantity <= 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Order quantity must be positive';
    END IF;

    SELECT tick_size, lot_size, is_active
      INTO v_tick_size, v_lot_size, v_active
      FROM stocks
     WHERE stock_id = NEW.stock_id
     LIMIT 1;

    IF v_active IS NULL OR v_active = 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Cannot place order on inactive or missing stock';
    END IF;

    IF MOD(NEW.quantity, v_lot_size) <> 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Order quantity must be a multiple of stock lot_size';
    END IF;

    IF NEW.order_type = 'LIMIT' THEN
        IF NEW.limit_price IS NULL OR NEW.limit_price <= 0 THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'LIMIT order requires a positive limit_price';
        END IF;
        IF ABS(NEW.limit_price - ROUND(NEW.limit_price / v_tick_size) * v_tick_size) > 0.0001 THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Limit price must align with stock tick_size';
        END IF;
    END IF;
END$$

DROP TRIGGER IF EXISTS trg_orders_after_update$$
CREATE TRIGGER trg_orders_after_update
AFTER UPDATE ON orders
FOR EACH ROW
BEGIN
    IF NEW.status IN ('FILLED', 'CANCELLED', 'REJECTED') AND NEW.reserved_amount <> 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Order reservation must be released when terminal';
    END IF;

    INSERT INTO audit_log (table_name, record_id, action, old_json, new_json)
    VALUES (
        'orders',
        NEW.order_id,
        'UPDATE',
        JSON_OBJECT('status', OLD.status, 'filled_quantity', OLD.filled_quantity, 'reserved_amount', OLD.reserved_amount),
        JSON_OBJECT('status', NEW.status, 'filled_quantity', NEW.filled_quantity, 'reserved_amount', NEW.reserved_amount)
    );
END$$

DROP TRIGGER IF EXISTS trg_trades_after_insert$$
CREATE TRIGGER trg_trades_after_insert
AFTER INSERT ON trades
FOR EACH ROW
BEGIN
    DECLARE v_bucket_1m DATETIME(6);
    DECLARE v_bucket_1d DATETIME(6);

    SET v_bucket_1m = STR_TO_DATE(DATE_FORMAT(NEW.executed_at, '%Y-%m-%d %H:%i:00'), '%Y-%m-%d %H:%i:%s');
    SET v_bucket_1d = CAST(DATE(NEW.executed_at) AS DATETIME(6));

    UPDATE stocks
       SET current_price = NEW.price,
           day_high = GREATEST(day_high, NEW.price),
           day_low = LEAST(day_low, NEW.price),
           day_volume = day_volume + NEW.quantity
     WHERE stock_id = NEW.stock_id;

    CALL sp_upsert_candle(NEW.stock_id, NEW.run_id, '1M', v_bucket_1m, NEW.sim_ts_ns, NEW.price, NEW.price, NEW.price, NEW.price, NEW.quantity, 1);
    CALL sp_upsert_candle(NEW.stock_id, NEW.run_id, '1D', v_bucket_1d, NEW.sim_ts_ns, NEW.price, NEW.price, NEW.price, NEW.price, NEW.quantity, 1);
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

DROP TRIGGER IF EXISTS trg_holdings_before_update$$
CREATE TRIGGER trg_holdings_before_update
BEFORE UPDATE ON holdings
FOR EACH ROW
BEGIN
    IF NEW.quantity < 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Holding quantity cannot be negative';
    END IF;
    IF NEW.reserved_quantity < 0 OR NEW.reserved_quantity > NEW.quantity THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Holding reserved_quantity must be between 0 and quantity';
    END IF;
END$$

DROP TRIGGER IF EXISTS trg_holdings_after_update$$
CREATE TRIGGER trg_holdings_after_update
AFTER UPDATE ON holdings
FOR EACH ROW
BEGIN
    INSERT INTO audit_log (table_name, record_id, action, old_json, new_json)
    VALUES (
        'holdings',
        NEW.holding_id,
        'UPDATE',
        JSON_OBJECT('quantity', OLD.quantity, 'reserved_quantity', OLD.reserved_quantity, 'avg_buy_price', OLD.avg_buy_price, 'realized_pnl', OLD.realized_pnl),
        JSON_OBJECT('quantity', NEW.quantity, 'reserved_quantity', NEW.reserved_quantity, 'avg_buy_price', NEW.avg_buy_price, 'realized_pnl', NEW.realized_pnl)
    );
END$$

DROP TRIGGER IF EXISTS trg_dividends_after_update$$
CREATE TRIGGER trg_dividends_after_update
AFTER UPDATE ON dividends
FOR EACH ROW
BEGIN
    IF OLD.status <> 'PAID' AND NEW.status = 'PAID' THEN
        INSERT INTO audit_log (table_name, record_id, action, old_json, new_json)
        VALUES (
            'dividends',
            NEW.dividend_id,
            'UPDATE',
            JSON_OBJECT('status', OLD.status, 'paid_on', OLD.paid_on),
            JSON_OBJECT('status', NEW.status, 'paid_on', NEW.paid_on, 'amount_per_share', NEW.amount_per_share)
        );
    END IF;
END$$

DELIMITER ;
