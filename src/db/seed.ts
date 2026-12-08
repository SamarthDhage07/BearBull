import type { Connection, RowDataPacket } from "mysql2/promise";
import { hashPassword } from "@/lib/auth/password";
import { applyMigrations, ensureDatabaseExists } from "./migrate";
import { getPool } from "./pool";

const DEMO_USERS: Array<[string, string, string, "ADMIN" | "TRADER"]> = [
  ["admin", "admin@bearbull.in", "Admin@12345", "ADMIN"],
  ["trader1", "trader1@bearbull.in", "Trader@12345", "TRADER"],
  ["trader2", "trader2@bearbull.in", "Trader@12345", "TRADER"],
  ["trader3", "trader3@bearbull.in", "Trader@12345", "TRADER"],
];

class SeededRandom {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 1;
  }
  next(): number {
    // Mulberry32
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  gauss(mean = 0, std = 1): number {
    const u1 = Math.max(1e-12, this.next());
    const u2 = this.next();
    return mean + std * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }
  uniform(min: number, max: number): number {
    return min + this.next() * (max - min);
  }
  randInt(min: number, max: number): number {
    return Math.floor(this.uniform(min, max + 1));
  }
}

export async function seedDemoUsers(conn?: Connection): Promise<number> {
  const pool = conn ? null : getPool();
  const c = conn ?? (await pool!.getConnection());
  let created = 0;

  try {
    for (const [username, email, plainPw, role] of DEMO_USERS) {
      const [existing] = await c.query<RowDataPacket[]>(
        "SELECT user_id FROM users WHERE username = ? LIMIT 1",
        [username]
      );
      if (existing.length > 0) continue;

      const pwHash = await hashPassword(plainPw);
      await c.query("CALL sp_register_user(?, ?, ?, ?, @out_uid)", [
        username,
        email,
        pwHash,
        role,
      ]);
      created += 1;
    }
    return created;
  } finally {
    if (!conn && "release" in c) {
      (c as { release: () => void }).release();
    }
  }
}

export async function seedHistoricalOhlcv(
  days = 252,
  seed = 2026,
  conn?: Connection
): Promise<number> {
  const rng = new SeededRandom(seed);
  let inserted = 0;

  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const startDate = new Date(today);
  startDate.setUTCDate(startDate.getUTCDate() - Math.floor(days * 1.45));

  const tradingDays: Date[] = [];
  const d = new Date(startDate);
  while (d <= today) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      tradingDays.push(new Date(d));
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  const targetDays = tradingDays.slice(-days);

  const pool = conn ? null : getPool();
  const c = conn ?? (await pool!.getConnection());

  try {
    const [stocks] = await c.query<RowDataPacket[]>(
      "SELECT stock_id, ticker, current_price FROM stocks ORDER BY stock_id"
    );

    for (const st of stocks) {
      const stockId = Number(st.stock_id);
      const [cntRows] = await c.query<RowDataPacket[]>(
        "SELECT COUNT(*) AS cnt FROM stock_price_history WHERE stock_id = ? AND interval_type = '1D'",
        [stockId]
      );
      if (Number(cntRows[0]?.cnt ?? 0) >= 30) {
        continue;
      }

      const anchor = Number(st.current_price);
      let price = Math.round(anchor * 0.88 * 100) / 100;
      let prevClose = price;
      const rows: Array<Array<unknown>> = [];

      for (const td of targetDays) {
        const drift = 0.0005 + 0.001 * ((anchor - price) / Math.max(1.0, anchor));
        const ret = drift + rng.gauss(0, 0.014);
        const openP = Math.max(1.0, Math.round(price * 100) / 100);
        const closeP = Math.max(1.0, Math.round(openP * Math.exp(ret) * 100) / 100);
        const wickUp = Math.abs(rng.gauss(0, 0.008)) * Math.max(openP, closeP);
        const wickDn = Math.abs(rng.gauss(0, 0.008)) * Math.max(openP, closeP);
        const highP = Math.round((Math.max(openP, closeP) + wickUp) * 100) / 100;
        const lowP = Math.max(0.5, Math.round((Math.min(openP, closeP) - wickDn) * 100) / 100);
        const vol = Math.round(rng.uniform(40000, 320000) * 100) / 100;
        const tCount = rng.randInt(120, 1400);

        rows.push([
          stockId,
          null,
          "1D",
          td.toISOString().slice(0, 19).replace("T", " "),
          null,
          openP,
          highP,
          lowP,
          closeP,
          vol,
          tCount,
        ]);

        prevClose = price;
        price = closeP;
      }

      if (rows.length > 0) {
        await c.beginTransaction();
        try {
          await c.query(
            `INSERT IGNORE INTO stock_price_history (
              stock_id, run_id, interval_type, bucket_start, sim_ts_ns,
              open, high, low, close, volume, trade_count
            ) VALUES ?`,
            [rows]
          );
          const last = rows[rows.length - 1];
          await c.query(
            `UPDATE stocks
                SET current_price = ?,
                    prev_close = ?,
                    day_open = ?,
                    day_high = ?,
                    day_low = ?,
                    day_volume = ?
              WHERE stock_id = ?`,
            [last[8], prevClose, last[5], last[6], last[7], last[9], stockId]
          );
          await c.commit();
          inserted += rows.length;
        } catch (err) {
          await c.rollback().catch(() => undefined);
          throw err;
        }
      }
    }
    return inserted;
  } finally {
    if (!conn && "release" in c) {
      (c as { release: () => void }).release();
    }
  }
}

export async function seedAll(options?: {
  createDb?: boolean;
  connection?: Connection;
}): Promise<{
  migrations_applied: string[];
  users_created: number;
  candles_inserted: number;
}> {
  if (options?.createDb) {
    await ensureDatabaseExists();
  }
  const migrationsApplied = await applyMigrations({
    maxPrefix: "007",
    connection: options?.connection,
  });
  const usersCreated = await seedDemoUsers(options?.connection);
  const candlesInserted = await seedHistoricalOhlcv(252, 2026, options?.connection);

  return {
    migrations_applied: migrationsApplied,
    users_created: usersCreated,
    candles_inserted: candlesInserted,
  };
}
