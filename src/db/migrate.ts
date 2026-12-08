import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { Connection, RowDataPacket } from "mysql2/promise";
import { getDbConfig, type DbConfig } from "./config";
import { configureSession, createServerConnectionWithoutDb, getPool } from "./pool";

const MIGRATION_FILE_RE = /^(00[1-7])_.*\.sql$/;

export function getSqlDir(): string {
  return path.resolve(process.cwd(), "db", "sql");
}

/**
 * Splits a MySQL script into executable statements while respecting
 * DELIMITER directives, quoted strings, backticks, and comments.
 */
export function parseSqlStatements(sqlText: string): string[] {
  const statements: string[] = [];
  let delimiter = ";";
  let buf: string[] = [];
  const lines = sqlText.match(/[^\n]*\n|[^\n]+$/g) ?? [];

  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inBlockComment = false;

  for (const line of lines) {
    const stripped = line.trim();
    if (
      !inSingle &&
      !inDouble &&
      !inBacktick &&
      !inBlockComment &&
      stripped.toUpperCase().startsWith("DELIMITER ")
    ) {
      const pending = buf.join("").trim();
      if (pending) {
        statements.push(pending);
        buf = [];
      }
      delimiter = stripped.slice("DELIMITER ".length).trim();
      continue;
    }

    let i = 0;
    const n = line.length;
    while (i < n) {
      const ch = line[i];
      const nxt = i + 1 < n ? line[i + 1] : "";

      if (inBlockComment) {
        buf.push(ch);
        if (ch === "*" && nxt === "/") {
          buf.push(nxt);
          i += 2;
          inBlockComment = false;
          continue;
        }
        i += 1;
        continue;
      }

      if (!inSingle && !inDouble && !inBacktick) {
        if (
          (ch === "-" &&
            nxt === "-" &&
            (i + 2 >= n || [" ", "\t", "\r", "\n"].includes(line[i + 2]))) ||
          ch === "#"
        ) {
          break;
        }
        if (ch === "/" && nxt === "*") {
          inBlockComment = true;
          buf.push(ch, nxt);
          i += 2;
          continue;
        }
        if (delimiter && line.startsWith(delimiter, i)) {
          const stmt = buf.join("").trim();
          if (stmt) {
            statements.push(stmt);
          }
          buf = [];
          i += delimiter.length;
          continue;
        }
      }

      buf.push(ch);
      if (ch === "\\" && (inSingle || inDouble) && i + 1 < n) {
        buf.push(line[i + 1]);
        i += 2;
        continue;
      }
      if (ch === "'" && !inDouble && !inBacktick) {
        inSingle = !inSingle;
      } else if (ch === '"' && !inSingle && !inBacktick) {
        inDouble = !inDouble;
      } else if (ch === "`" && !inSingle && !inDouble) {
        inBacktick = !inBacktick;
      }
      i += 1;
    }
  }

  const trailing = buf.join("").trim();
  if (trailing) {
    statements.push(trailing);
  }

  return statements.filter((s) => s.trim().length > 0);
}

export async function ensureDatabaseExists(cfg?: DbConfig): Promise<void> {
  const effective = cfg ?? getDbConfig();
  const conn = await createServerConnectionWithoutDb(effective);
  try {
    const safeDb = effective.mysqlDatabase.replace(/`/g, "``");
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${safeDb}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } finally {
    await conn.end();
  }
}

async function ensureMigrationsTable(conn: Connection): Promise<void> {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(64) NOT NULL PRIMARY KEY,
      filename VARCHAR(255) NOT NULL,
      checksum CHAR(64) NOT NULL,
      applied_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}

export async function applyMigrations(options?: {
  sqlDir?: string;
  maxPrefix?: string;
  connection?: Connection;
}): Promise<string[]> {
  const sqlDir = options?.sqlDir ?? getSqlDir();
  const maxPrefix = options?.maxPrefix ?? "007";

  const ownConn = !options?.connection;
  const pool = options?.connection ? null : getPool();
  const conn = options?.connection ?? (await pool!.getConnection());

  try {
    await configureSession(conn);
    await ensureMigrationsTable(conn);

    const [appliedRows] = await conn.query<RowDataPacket[]>(
      "SELECT version, checksum FROM schema_migrations"
    );
    const appliedMap = new Map<string, string>(
      appliedRows.map((r) => [String(r.version), String(r.checksum)])
    );

    const files = fs
      .readdirSync(sqlDir)
      .filter((name) => MIGRATION_FILE_RE.test(name) && name.slice(0, 3) <= maxPrefix)
      .sort();

    const newlyApplied: string[] = [];

    for (const filename of files) {
      const version = filename.split("_", 1)[0];
      if (appliedMap.has(version)) {
        continue;
      }

      const fullPath = path.join(sqlDir, filename);
      const sqlText = fs.readFileSync(fullPath, "utf-8");
      const checksum = crypto.createHash("sha256").update(sqlText, "utf-8").digest("hex");
      const statements = parseSqlStatements(sqlText);

      await conn.beginTransaction();
      try {
        for (const stmt of statements) {
          await conn.query(stmt);
        }
        await conn.query(
          "INSERT INTO schema_migrations (version, filename, checksum) VALUES (?, ?, ?)",
          [version, filename, checksum]
        );
        await conn.commit();
        newlyApplied.push(filename);
      } catch (err) {
        await conn.rollback().catch(() => undefined);
        throw err;
      }
    }

    return newlyApplied;
  } finally {
    if (ownConn && "release" in conn) {
      (conn as { release: () => void }).release();
    }
  }
}
