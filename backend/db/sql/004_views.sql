-- 004_views.sql
-- Relational views for wallet statements, market overview, portfolios, and leaderboards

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
