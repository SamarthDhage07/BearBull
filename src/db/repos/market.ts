import type { RowDataPacket } from "mysql2/promise";
import { HttpError, withConnection } from "../pool";

const VALID_INTERVALS = new Set(["TICK", "1M", "5M", "1D"]);

export async function listStocks(limit = 100, offset = 0) {
  return withConnection(async (conn) => {
    const [cntRows] = await conn.execute<RowDataPacket[]>(
      "SELECT COUNT(*) AS cnt FROM v_market_overview WHERE is_active = 1 AND is_listed = 1"
    );
    const total = Number(cntRows[0]?.cnt ?? 0);

    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT * FROM v_market_overview
        WHERE is_active = 1 AND is_listed = 1
        ORDER BY stock_id ASC
        LIMIT ? OFFSET ?`,
      [limit, offset]
    );

    return { items: rows, total, limit, offset };
  });
}

export async function getStockDetail(stockId: number) {
  return withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      "SELECT * FROM v_market_overview WHERE stock_id = ? LIMIT 1",
      [stockId]
    );
    if (!rows[0]) {
      throw new HttpError(404, "Stock not found");
    }
    return rows[0];
  });
}

export async function getStockHistory(
  stockId: number,
  interval = "1D",
  fromTs?: string | null,
  toTs?: string | null,
  limit = 365
) {
  const iv = interval.toUpperCase();
  if (!VALID_INTERVALS.has(iv)) {
    throw new HttpError(
      400,
      `Invalid interval '${interval}'. Use one of TICK, 1M, 5M, 1D`
    );
  }

  await getStockDetail(stockId);

  const clauses = ["stock_id = ?", "interval_type = ?"];
  const params: Array<string | number> = [stockId, iv];

  if (fromTs) {
    clauses.push("bucket_start >= ?");
    params.push(fromTs);
  }
  if (toTs) {
    clauses.push("bucket_start <= ?");
    params.push(toTs);
  }
  params.push(limit);

  const rows = await withConnection(async (conn) => {
    const [res] = await conn.execute<RowDataPacket[]>(
      `SELECT price_id, stock_id, run_id, interval_type, bucket_start, sim_ts_ns,
              open, high, low, close, volume, trade_count
         FROM stock_price_history
        WHERE ${clauses.join(" AND ")}
        ORDER BY bucket_start DESC
        LIMIT ?`,
      params
    );
    return res;
  });

  rows.reverse();
  return { stock_id: stockId, interval: iv, items: rows };
}

export async function getOrderbookDepth(stockId: number, depth = 15) {
  const stock = await getStockDetail(stockId);
  return withConnection(async (conn) => {
    const [bids] = await conn.execute<RowDataPacket[]>(
      `SELECT price, remaining_quantity AS quantity, order_count
         FROM v_order_book_depth
        WHERE stock_id = ? AND side = 'BUY'
        ORDER BY price DESC
        LIMIT ?`,
      [stockId, depth]
    );
    const [asks] = await conn.execute<RowDataPacket[]>(
      `SELECT price, remaining_quantity AS quantity, order_count
         FROM v_order_book_depth
        WHERE stock_id = ? AND side = 'SELL'
        ORDER BY price ASC
        LIMIT ?`,
      [stockId, depth]
    );
    return {
      stock_id: stockId,
      ticker: String(stock.ticker),
      current_price: Number(stock.current_price),
      price_source: String(stock.price_source),
      bids,
      asks,
    };
  });
}

export async function getMarketOverview() {
  return withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT * FROM v_market_overview
        WHERE is_active = 1 AND is_listed = 1
        ORDER BY day_volume DESC`
    );
    return rows;
  });
}

export async function getTopMovers(limit = 5) {
  return withConnection(async (conn) => {
    const [gainers] = await conn.execute<RowDataPacket[]>(
      "SELECT * FROM v_top_movers ORDER BY gainer_rank ASC LIMIT ?",
      [limit]
    );
    const [losers] = await conn.execute<RowDataPacket[]>(
      "SELECT * FROM v_top_movers ORDER BY loser_rank ASC LIMIT ?",
      [limit]
    );
    return { gainers, losers };
  });
}

export async function getSectorPerformance() {
  return withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      "SELECT * FROM v_sector_performance ORDER BY avg_change_pct DESC"
    );
    return rows;
  });
}

export async function searchCompaniesAndStocks(q: string, limit = 20) {
  const term = q.trim();
  if (!term) return [];
  return withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT
          s.stock_id,
          s.ticker,
          c.company_id,
          c.name AS company_name,
          sec.name AS sector_name,
          s.current_price,
          fn_day_change_pct(s.stock_id) AS day_change_pct,
          s.day_volume,
          s.price_source,
          MATCH(c.name, c.description) AGAINST(? IN NATURAL LANGUAGE MODE) AS relevance
        FROM stocks s
        INNER JOIN companies c ON c.company_id = s.company_id
        INNER JOIN sectors sec ON sec.sector_id = c.sector_id
        WHERE s.is_active = 1 AND c.is_listed = 1
          AND (
              UPPER(s.ticker) LIKE CONCAT(UPPER(?), '%')
              OR UPPER(c.name) LIKE CONCAT('%', UPPER(?), '%')
              OR MATCH(c.name, c.description) AGAINST(? IN NATURAL LANGUAGE MODE)
          )
        ORDER BY (UPPER(s.ticker) = UPPER(?)) DESC, relevance DESC, s.ticker ASC
        LIMIT ?`,
      [term, term, term, term, term, limit]
    );
    return rows;
  });
}
