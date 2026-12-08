import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import {
  HttpError,
  mapMysqlErrorToHttp,
  withConnection,
  withDeadlockRetry,
  withTransaction,
} from "../pool";

const VALID_INTERVALS = new Set(["TICK", "1M", "5M", "1D"]);

export async function getUserLeaderboard(limit = 50, offset = 0) {
  return withConnection(async (conn) => {
    const [cntRows] = await conn.execute<RowDataPacket[]>(
      "SELECT COUNT(*) AS cnt FROM v_leaderboard_users"
    );
    const total = Number(cntRows[0]?.cnt ?? 0);

    const [rows] = await conn.execute<RowDataPacket[]>(
      "SELECT * FROM v_leaderboard_users ORDER BY rank_pos ASC LIMIT ? OFFSET ?",
      [limit, offset]
    );
    return { items: rows, total, limit, offset };
  });
}

export async function getAgentLeaderboard(
  runId?: number | null,
  limit = 50,
  offset = 0
) {
  return withConnection(async (conn) => {
    let targetRunId = runId ?? null;
    if (targetRunId == null) {
      const [latest] = await conn.execute<RowDataPacket[]>(
        "SELECT run_id FROM simulation_runs ORDER BY started_at DESC, run_id DESC LIMIT 1"
      );
      targetRunId = latest[0]?.run_id ? Number(latest[0].run_id) : null;
    }

    if (targetRunId == null) {
      return { run_id: null, items: [], total: 0, limit, offset };
    }

    const [cntRows] = await conn.execute<RowDataPacket[]>(
      "SELECT COUNT(*) AS cnt FROM v_leaderboard_agents WHERE run_id = ?",
      [targetRunId]
    );
    const total = Number(cntRows[0]?.cnt ?? 0);

    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT * FROM v_leaderboard_agents
        WHERE run_id = ?
        ORDER BY rank_pos ASC
        LIMIT ? OFFSET ?`,
      [targetRunId, limit, offset]
    );

    return { run_id: targetRunId, items: rows, total, limit, offset };
  });
}

export async function getStockAnalytics(
  stockId: number,
  interval = "1D",
  fromTs?: string | null,
  toTs?: string | null
) {
  const iv = interval.toUpperCase();
  if (!VALID_INTERVALS.has(iv)) {
    throw new HttpError(400, "Invalid interval");
  }

  return withConnection(async (conn) => {
    const [stockRows] = await conn.execute<RowDataPacket[]>(
      "SELECT * FROM v_market_overview WHERE stock_id = ? LIMIT 1",
      [stockId]
    );
    if (!stockRows[0]) {
      throw new HttpError(404, "Stock not found");
    }

    const [sma5Rows] = await conn.execute<RowDataPacket[]>(
      "SELECT fn_sma(?, 5, ?) AS val",
      [stockId, iv]
    );
    const [sma20Rows] = await conn.execute<RowDataPacket[]>(
      "SELECT fn_sma(?, 20, ?) AS val",
      [stockId, iv]
    );

    const [spResult] = await conn.query<RowDataPacket[][]>(
      "CALL sp_stock_analytics(?, ?, ?, ?)",
      [stockId, fromTs ?? null, toTs ?? null, iv]
    );
    const series = Array.isArray(spResult) && Array.isArray(spResult[0]) ? spResult[0] : [];

    return {
      stock: stockRows[0],
      interval: iv,
      sma_5: Number(sma5Rows[0]?.val ?? 0),
      sma_20: Number(sma20Rows[0]?.val ?? 0),
      series: series.slice(-180),
    };
  });
}

export async function getVolumeBreakdown() {
  return withConnection(async (conn) => {
    const [byStock] = await conn.execute<RowDataPacket[]>(
      `SELECT stock_id, ticker, company_name, sector_name, day_volume, current_price,
              ROUND(day_volume * current_price, 4) AS turnover
         FROM v_market_overview
        WHERE is_active = 1 AND is_listed = 1
        ORDER BY day_volume DESC`
    );
    const [bySector] = await conn.execute<RowDataPacket[]>(
      "SELECT * FROM v_sector_performance ORDER BY total_day_volume DESC"
    );
    return { by_stock: byStock, by_sector: bySector };
  });
}

// ======================== ADMIN OPERATIONS ========================

export async function listSectors() {
  return withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      "SELECT sector_id, name FROM sectors ORDER BY name ASC"
    );
    return rows;
  });
}

export async function createCompany(params: {
  name: string;
  sectorId: number;
  description?: string | null;
  listedOn?: string;
}) {
  const listedOn = params.listedOn ?? new Date().toISOString().slice(0, 10);
  try {
    return await withTransaction(async (conn) => {
      const [res] = await conn.execute<ResultSetHeader>(
        `INSERT INTO companies (name, sector_id, description, listed_on, is_listed)
         VALUES (?, ?, ?, ?, 1)`,
        [params.name.trim(), params.sectorId, params.description ?? null, listedOn]
      );
      const cid = res.insertId;
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT c.*, s.name AS sector_name
           FROM companies c
          INNER JOIN sectors s ON s.sector_id = c.sector_id
          WHERE c.company_id = ?`,
        [cid]
      );
      return rows[0];
    });
  } catch (err) {
    const httpErr = mapMysqlErrorToHttp(err);
    if (httpErr.status === 409) {
      throw new HttpError(409, "Company name already exists");
    }
    throw httpErr;
  }
}

export async function updateCompany(params: {
  companyId: number;
  name?: string;
  sectorId?: number;
  description?: string | null;
  isListed?: boolean;
}) {
  const fields: string[] = [];
  const args: Array<string | number | null> = [];

  if (params.name !== undefined) {
    fields.push("name = ?");
    args.push(params.name.trim());
  }
  if (params.sectorId !== undefined) {
    fields.push("sector_id = ?");
    args.push(params.sectorId);
  }
  if (params.description !== undefined) {
    fields.push("description = ?");
    args.push(params.description);
  }
  if (params.isListed !== undefined) {
    fields.push("is_listed = ?");
    args.push(params.isListed ? 1 : 0);
  }

  if (fields.length === 0) {
    throw new HttpError(400, "No fields supplied to update");
  }
  args.push(params.companyId);

  try {
    return await withTransaction(async (conn) => {
      const [res] = await conn.execute<ResultSetHeader>(
        `UPDATE companies SET ${fields.join(", ")} WHERE company_id = ?`,
        args
      );
      if (res.affectedRows === 0) {
        throw new HttpError(404, "Company not found");
      }
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT c.*, s.name AS sector_name
           FROM companies c
          INNER JOIN sectors s ON s.sector_id = c.sector_id
          WHERE c.company_id = ?`,
        [params.companyId]
      );
      return rows[0];
    });
  } catch (err) {
    throw mapMysqlErrorToHttp(err);
  }
}

export async function softDelistCompany(companyId: number) {
  return withTransaction(async (conn) => {
    const [res] = await conn.execute<ResultSetHeader>(
      "UPDATE companies SET is_listed = 0 WHERE company_id = ?",
      [companyId]
    );
    if (res.affectedRows === 0) {
      throw new HttpError(404, "Company not found");
    }
    await conn.execute("UPDATE stocks SET is_active = 0 WHERE company_id = ?", [
      companyId,
    ]);
    return { company_id: companyId, is_listed: false };
  });
}

export async function createStock(params: {
  companyId: number;
  ticker: string;
  initialPrice: number;
  tickSize?: number;
  lotSize?: number;
  totalShares?: number;
  priceSource?: "ENGINE" | "FEED";
}) {
  try {
    return await withTransaction(async (conn) => {
      const [res] = await conn.execute<ResultSetHeader>(
        `INSERT INTO stocks (
            company_id, ticker, tick_size, lot_size, total_shares,
            current_price, prev_close, day_open, day_high, day_low, day_volume, price_source, is_active
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.0000, ?, 1)`,
        [
          params.companyId,
          params.ticker.trim().toUpperCase(),
          params.tickSize ?? 0.05,
          params.lotSize ?? 1,
          params.totalShares ?? 1000000,
          params.initialPrice,
          params.initialPrice,
          params.initialPrice,
          params.initialPrice,
          params.initialPrice,
          (params.priceSource ?? "FEED").toUpperCase(),
        ]
      );
      const sid = res.insertId;
      const [rows] = await conn.execute<RowDataPacket[]>(
        "SELECT * FROM v_market_overview WHERE stock_id = ?",
        [sid]
      );
      return rows[0];
    });
  } catch (err) {
    const httpErr = mapMysqlErrorToHttp(err);
    if (httpErr.status === 409) {
      throw new HttpError(409, "Ticker already exists");
    }
    throw httpErr;
  }
}

export async function updateStock(params: {
  stockId: number;
  tickSize?: number;
  lotSize?: number;
  priceSource?: "ENGINE" | "FEED";
  isActive?: boolean;
}) {
  const fields: string[] = [];
  const args: Array<string | number> = [];

  if (params.tickSize !== undefined) {
    fields.push("tick_size = ?");
    args.push(params.tickSize);
  }
  if (params.lotSize !== undefined) {
    fields.push("lot_size = ?");
    args.push(params.lotSize);
  }
  if (params.priceSource !== undefined) {
    fields.push("price_source = ?");
    args.push(params.priceSource.toUpperCase());
  }
  if (params.isActive !== undefined) {
    fields.push("is_active = ?");
    args.push(params.isActive ? 1 : 0);
  }

  if (fields.length === 0) {
    throw new HttpError(400, "No fields supplied to update");
  }
  args.push(params.stockId);

  return withTransaction(async (conn) => {
    const [res] = await conn.execute<ResultSetHeader>(
      `UPDATE stocks SET ${fields.join(", ")} WHERE stock_id = ?`,
      args
    );
    if (res.affectedRows === 0) {
      throw new HttpError(404, "Stock not found");
    }
    const [rows] = await conn.execute<RowDataPacket[]>(
      "SELECT * FROM v_market_overview WHERE stock_id = ?",
      [params.stockId]
    );
    return rows[0];
  });
}

export async function softDeactivateStock(stockId: number) {
  return withTransaction(async (conn) => {
    const [res] = await conn.execute<ResultSetHeader>(
      "UPDATE stocks SET is_active = 0 WHERE stock_id = ?",
      [stockId]
    );
    if (res.affectedRows === 0) {
      throw new HttpError(404, "Stock not found");
    }
    return { stock_id: stockId, is_active: false };
  });
}

export async function listDividends(limit = 50) {
  return withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT d.*, s.ticker
         FROM dividends d
        INNER JOIN stocks s ON s.stock_id = d.stock_id
        ORDER BY d.dividend_id DESC
        LIMIT ?`,
      [limit]
    );
    return rows;
  });
}

export async function declareDividend(stockId: number, amountPerShare: number) {
  try {
    return await withDeadlockRetry(async () => {
      return withConnection(async (conn) => {
        await conn.query("CALL sp_declare_dividend(?, ?, @did)", [
          stockId,
          amountPerShare,
        ]);
        const [outRows] = await conn.query<RowDataPacket[]>(
          "SELECT @did AS did"
        );
        const did = Number(outRows[0]?.did);
        const [rows] = await conn.execute<RowDataPacket[]>(
          `SELECT d.*, s.ticker
             FROM dividends d
            INNER JOIN stocks s ON s.stock_id = d.stock_id
            WHERE d.dividend_id = ?`,
          [did]
        );
        return rows[0];
      });
    });
  } catch (err) {
    throw mapMysqlErrorToHttp(err);
  }
}

export async function payDividend(
  dividendId: number
): Promise<Record<string, unknown>> {
  try {
    return await withDeadlockRetry(async () => {
      return withConnection(async (conn) => {
        const [res] = await conn.query<RowDataPacket[][]>(
          "CALL sp_pay_dividend(?)",
          [dividendId]
        );
        const summary = Array.isArray(res) && Array.isArray(res[0]) ? res[0][0] : {};
        return (summary as Record<string, unknown>) ?? {};
      });
    });
  } catch (err) {
    throw mapMysqlErrorToHttp(err);
  }
}

export async function runEndOfDay(): Promise<Record<string, unknown>> {
  try {
    return await withDeadlockRetry(async () => {
      return withConnection(async (conn) => {
        const [res] = await conn.query<RowDataPacket[][]>(
          "CALL sp_end_of_day()"
        );
        const summary = Array.isArray(res) && Array.isArray(res[0]) ? res[0][0] : {};
        return (summary as Record<string, unknown>) ?? {};
      });
    });
  } catch (err) {
    throw mapMysqlErrorToHttp(err);
  }
}
