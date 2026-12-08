import type { RowDataPacket } from "mysql2/promise";
import {
  HttpError,
  mapMysqlErrorToHttp,
  withConnection,
  withDeadlockRetry,
  withTransaction,
} from "../pool";

export interface RegisteredUserRow {
  user_id: number;
  username: string;
  email: string;
  role: "TRADER" | "ADMIN" | "AGENT";
  is_active: boolean;
  created_at: Date | string;
  wallet_id: number;
  balance: number;
  reserved_balance: number;
  available_balance: number;
}

export async function registerUser(
  username: string,
  email: string,
  passwordHash: string,
  role: "TRADER" | "ADMIN" | "AGENT" = "TRADER"
): Promise<RegisteredUserRow> {
  try {
    return await withDeadlockRetry(async () => {
      return withConnection(async (conn) => {
        await conn.query("CALL sp_register_user(?, ?, ?, ?, @out_uid)", [
          username,
          email,
          passwordHash,
          role,
        ]);
        const [uidRows] = await conn.query<RowDataPacket[]>(
          "SELECT @out_uid AS uid"
        );
        const userId = Number(uidRows[0]?.uid);
        if (!userId) {
          throw new HttpError(500, "Failed to retrieve created user ID");
        }

        const [rows] = await conn.execute<RowDataPacket[]>(
          `SELECT u.user_id, u.username, u.email, u.role, u.is_active, u.created_at,
                  w.wallet_id, w.balance, w.reserved_balance, fn_available_balance(u.user_id) AS available_balance
             FROM users u
            INNER JOIN wallets w ON w.user_id = u.user_id
            WHERE u.user_id = ?
            LIMIT 1`,
          [userId]
        );
        const r = rows[0];
        return {
          user_id: Number(r.user_id),
          username: String(r.username),
          email: String(r.email),
          role: r.role as "TRADER" | "ADMIN" | "AGENT",
          is_active: Boolean(r.is_active),
          created_at: r.created_at,
          wallet_id: Number(r.wallet_id),
          balance: Number(r.balance),
          reserved_balance: Number(r.reserved_balance),
          available_balance: Number(r.available_balance),
        };
      });
    });
  } catch (err) {
    const httpErr = mapMysqlErrorToHttp(err);
    if (httpErr.status === 409) {
      throw new HttpError(409, "Username or email already registered");
    }
    throw httpErr;
  }
}

export async function getUserByLogin(identifier: string): Promise<{
  user_id: number;
  username: string;
  email: string;
  password_hash: string;
  role: "TRADER" | "ADMIN" | "AGENT";
  is_active: boolean;
  created_at: Date | string;
  last_login_at: Date | string | null;
} | null> {
  const ident = identifier.trim();
  return withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT user_id, username, email, password_hash, role, is_active, created_at, last_login_at
         FROM users
        WHERE username = ? OR email = ?
        LIMIT 1`,
      [ident, ident.toLowerCase()]
    );
    const r = rows[0];
    if (!r) return null;
    return {
      user_id: Number(r.user_id),
      username: String(r.username),
      email: String(r.email),
      password_hash: String(r.password_hash),
      role: r.role as "TRADER" | "ADMIN" | "AGENT",
      is_active: Boolean(r.is_active),
      created_at: r.created_at,
      last_login_at: r.last_login_at ?? null,
    };
  });
}

export async function touchLastLogin(userId: number): Promise<void> {
  await withTransaction(async (conn) => {
    await conn.execute(
      "UPDATE users SET last_login_at = CURRENT_TIMESTAMP(6) WHERE user_id = ?",
      [userId]
    );
  });
}

export async function updatePasswordHash(
  userId: number,
  newHash: string
): Promise<void> {
  await withTransaction(async (conn) => {
    await conn.execute("UPDATE users SET password_hash = ? WHERE user_id = ?", [
      newHash,
      userId,
    ]);
  });
}

export interface WalletSummary {
  wallet_id: number;
  user_id: number;
  balance: number;
  reserved_balance: number;
  available_balance: number;
  currency: string;
  updated_at: Date | string;
}

export async function getWalletSummary(userId: number): Promise<WalletSummary> {
  return withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT wallet_id, user_id, balance, reserved_balance,
              fn_available_balance(user_id) AS available_balance, currency, updated_at
         FROM wallets
        WHERE user_id = ?
        LIMIT 1`,
      [userId]
    );
    const r = rows[0];
    if (!r) {
      throw new HttpError(404, "Wallet not found");
    }
    return {
      wallet_id: Number(r.wallet_id),
      user_id: Number(r.user_id),
      balance: Number(r.balance),
      reserved_balance: Number(r.reserved_balance),
      available_balance: Number(r.available_balance),
      currency: String(r.currency),
      updated_at: r.updated_at,
    };
  });
}

export async function walletDeposit(
  userId: number,
  amount: number,
  description = "Cash deposit"
): Promise<WalletSummary> {
  try {
    await withDeadlockRetry(async () => {
      await withConnection(async (conn) => {
        await conn.query("CALL sp_wallet_deposit(?, ?, ?)", [
          userId,
          amount,
          description,
        ]);
      });
    });
    return getWalletSummary(userId);
  } catch (err) {
    throw mapMysqlErrorToHttp(err);
  }
}

export async function walletWithdraw(
  userId: number,
  amount: number,
  description = "Cash withdrawal"
): Promise<WalletSummary> {
  try {
    await withDeadlockRetry(async () => {
      await withConnection(async (conn) => {
        await conn.query("CALL sp_wallet_withdraw(?, ?, ?)", [
          userId,
          amount,
          description,
        ]);
      });
    });
    return getWalletSummary(userId);
  } catch (err) {
    throw mapMysqlErrorToHttp(err);
  }
}

export async function listWalletTransactions(
  userId: number,
  limit = 50,
  offset = 0
) {
  return withConnection(async (conn) => {
    const [cntRows] = await conn.execute<RowDataPacket[]>(
      "SELECT COUNT(*) AS cnt FROM v_wallet_statement WHERE user_id = ?",
      [userId]
    );
    const total = Number(cntRows[0]?.cnt ?? 0);

    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT wtx_id, wallet_id, user_id, txn_type, amount, balance_after,
              running_ledger_balance, order_id, trade_id, description, created_at
         FROM v_wallet_statement
        WHERE user_id = ?
        ORDER BY created_at DESC, wtx_id DESC
        LIMIT ? OFFSET ?`,
      [userId, limit, offset]
    );
    return {
      items: rows,
      total,
      limit,
      offset,
    };
  });
}
