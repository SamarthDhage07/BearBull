import mysql, {
  type Pool,
  type PoolConnection,
  type PoolOptions,
  type ResultSetHeader,
  type RowDataPacket,
} from "mysql2/promise";
import { getDbConfig, type DbConfig } from "./config";

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "HttpError";
  }
}

export class DbUnavailableError extends HttpError {
  constructor(message = "Database layer is unavailable") {
    super(503, message);
    this.name = "DbUnavailableError";
  }
}

interface GlobalPoolState {
  pool?: Pool;
  poolKey?: string;
  lastError?: string | null;
}

const globalForDb = globalThis as typeof globalThis & {
  __bearbullDb?: GlobalPoolState;
};

if (!globalForDb.__bearbullDb) {
  globalForDb.__bearbullDb = { lastError: null };
}

type ExtendedPoolOptions = PoolOptions & {
  allowPublicKeyRetrieval?: boolean;
};

function parseConnectionOptions(cfg: DbConfig, includeDatabase = true): ExtendedPoolOptions {
  const base: ExtendedPoolOptions = {
    waitForConnections: true,
    connectionLimit: 10,
    maxIdle: 5,
    idleTimeout: 60_000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
    timezone: "+00:00",
    decimalNumbers: true,
    supportBigNumbers: true,
    bigNumberStrings: false,
    multipleStatements: false,
    allowPublicKeyRetrieval: !cfg.mysqlSsl,
  };

  if (cfg.mysqlSsl) {
    base.ssl = { rejectUnauthorized: false };
  }

  if (cfg.databaseUrl && includeDatabase) {
    const u = new URL(cfg.databaseUrl);
    return {
      ...base,
      host: u.hostname,
      port: u.port ? Number(u.port) : 3306,
      user: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password),
      database: u.pathname.replace(/^\//, "") || cfg.mysqlDatabase,
    };
  }

  return {
    ...base,
    host: cfg.mysqlHost,
    port: cfg.mysqlPort,
    user: cfg.mysqlUser,
    password: cfg.mysqlPassword,
    ...(includeDatabase ? { database: cfg.mysqlDatabase } : {}),
  };
}

function buildPoolKey(cfg: DbConfig): string {
  return JSON.stringify([
    cfg.dbEnabled,
    cfg.databaseUrl,
    cfg.mysqlHost,
    cfg.mysqlPort,
    cfg.mysqlUser,
    cfg.mysqlDatabase,
    cfg.mysqlSsl,
  ]);
}

export function getPool(): Pool | null {
  const cfg = getDbConfig();
  const state = globalForDb.__bearbullDb!;

  if (!cfg.dbEnabled) {
    return null;
  }

  const key = buildPoolKey(cfg);
  if (state.pool && state.poolKey === key) {
    return state.pool;
  }

  if (state.pool) {
    void state.pool.end().catch(() => undefined);
    state.pool = undefined;
  }

  try {
    const opts = parseConnectionOptions(cfg, true);
    const pool = mysql.createPool(opts);
    state.pool = pool;
    state.poolKey = key;
    state.lastError = null;
    return pool;
  } catch (err) {
    state.lastError = err instanceof Error ? err.message : String(err);
    return null;
  }
}

export async function disposePool(): Promise<void> {
  const state = globalForDb.__bearbullDb!;
  if (state.pool) {
    const p = state.pool;
    state.pool = undefined;
    state.poolKey = undefined;
    await p.end().catch(() => undefined);
  }
}

export function createServerConnectionWithoutDb(cfg?: DbConfig): Promise<mysql.Connection> {
  const effective = cfg ?? getDbConfig();
  const opts = parseConnectionOptions(effective, false);
  return mysql.createConnection({
    host: opts.host,
    port: opts.port,
    user: opts.user,
    password: opts.password,
    timezone: "+00:00",
    decimalNumbers: true,
    ...(opts.ssl ? { ssl: opts.ssl } : { allowPublicKeyRetrieval: true }),
  } as mysql.ConnectionOptions);
}

export async function configureSession(conn: PoolConnection | mysql.Connection): Promise<void> {
  await conn.query("SET time_zone = '+00:00'");
  await conn.query(
    "SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'"
  );
}

export async function checkDbHealth(): Promise<{
  enabled: boolean;
  connected: boolean;
  status: string;
  mysql_version?: string;
  database?: string;
  latency_ms?: number;
  message?: string;
}> {
  const cfg = getDbConfig();
  if (!cfg.dbEnabled) {
    return {
      enabled: false,
      connected: false,
      status: "disabled",
      message: "Database layer is disabled (BEARBULL_DB_ENABLED=false)",
    };
  }

  const pool = getPool();
  if (!pool) {
    return {
      enabled: true,
      connected: false,
      status: "unavailable",
      message: globalForDb.__bearbullDb?.lastError || "Database pool could not be initialized",
    };
  }

  const t0 = performance.now();
  try {
    const [rows] = await pool.query<RowDataPacket[]>("SELECT VERSION() AS ver");
    const ver = rows[0]?.ver ? String(rows[0].ver) : "8.0";
    const latencyMs = Math.round((performance.now() - t0) * 100) / 100;
    return {
      enabled: true,
      connected: true,
      status: "ok",
      mysql_version: ver,
      database: cfg.mysqlDatabase,
      latency_ms: latencyMs,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      enabled: true,
      connected: false,
      status: "unreachable",
      message: `MySQL unreachable: ${msg}`,
    };
  }
}

export function requirePool(): Pool {
  const cfg = getDbConfig();
  if (!cfg.dbEnabled) {
    throw new DbUnavailableError(
      "Database layer is disabled (set BEARBULL_DB_ENABLED=true to enable)."
    );
  }
  const pool = getPool();
  if (!pool) {
    throw new DbUnavailableError(
      globalForDb.__bearbullDb?.lastError || "MySQL database pool is unavailable."
    );
  }
  return pool;
}

export async function withConnection<T>(
  fn: (conn: PoolConnection) => Promise<T>
): Promise<T> {
  const pool = requirePool();
  let conn: PoolConnection;
  try {
    conn = await pool.getConnection();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new DbUnavailableError(`MySQL connection failed: ${msg}`);
  }
  try {
    await configureSession(conn);
    return await fn(conn);
  } finally {
    conn.release();
  }
}

export async function withTransaction<T>(
  fn: (conn: PoolConnection) => Promise<T>
): Promise<T> {
  return withConnection(async (conn) => {
    await conn.beginTransaction();
    try {
      const res = await fn(conn);
      await conn.commit();
      return res;
    } catch (err) {
      await conn.rollback().catch(() => undefined);
      throw err;
    }
  });
}

export function extractMysqlError(err: unknown): {
  errno: number | null;
  sqlState: string | null;
  message: string;
} {
  if (err && typeof err === "object") {
    const e = err as { errno?: number; code?: string; sqlState?: string; sqlMessage?: string; message?: string };
    return {
      errno: typeof e.errno === "number" ? e.errno : null,
      sqlState: e.sqlState ?? null,
      message: e.sqlMessage || e.message || String(err),
    };
  }
  return { errno: null, sqlState: null, message: String(err) };
}

export function isDeadlockError(err: unknown): boolean {
  const { errno } = extractMysqlError(err);
  return errno === 1213;
}

export async function withDeadlockRetry<T>(
  fn: () => Promise<T>,
  maxRetries = 2
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (isDeadlockError(err) && attempt < maxRetries) {
        attempt += 1;
        await new Promise((r) => setTimeout(r, 15 * attempt));
        continue;
      }
      throw err;
    }
  }
}

export function mapMysqlErrorToHttp(err: unknown): HttpError {
  if (err instanceof HttpError) return err;
  const { errno, message } = extractMysqlError(err);
  if (errno === 1062) {
    return new HttpError(409, message || "Duplicate record");
  }
  if (errno === 1644 || errno === 3819 || errno === 1452) {
    return new HttpError(400, message);
  }
  if (errno === 2002 || errno === 2003 || errno === 2013 || errno === 1045) {
    return new DbUnavailableError(`MySQL connection failed: ${message}`);
  }
  return new HttpError(500, message || "Database error");
}

export type { Pool, PoolConnection, ResultSetHeader, RowDataPacket };
