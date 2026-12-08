import type { RowDataPacket } from "mysql2/promise";
import {
  HttpError,
  mapMysqlErrorToHttp,
  withConnection,
  withDeadlockRetry,
} from "../pool";

export async function getOrderById(orderId: number) {
  return withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT o.*, s.ticker, s.price_source, s.current_price
         FROM orders o
        INNER JOIN stocks s ON s.stock_id = o.stock_id
        WHERE o.order_id = ?
        LIMIT 1`,
      [orderId]
    );
    return rows[0] ?? null;
  });
}

export async function executeTrade(params: {
  buyOrderId: number | null;
  sellOrderId: number | null;
  price: number;
  quantity: number;
  runId?: number | null;
  simTsNs?: number | null;
}): Promise<void> {
  try {
    await withDeadlockRetry(async () => {
      await withConnection(async (conn) => {
        await conn.query("CALL sp_execute_trade(?, ?, ?, ?, ?, ?)", [
          params.buyOrderId,
          params.sellOrderId,
          params.price,
          params.quantity,
          params.runId ?? null,
          params.simTsNs ?? null,
        ]);
      });
    });
  } catch (err) {
    throw mapMysqlErrorToHttp(err);
  }
}

export async function executeMarketFill(orderId: number): Promise<void> {
  try {
    await withDeadlockRetry(async () => {
      await withConnection(async (conn) => {
        await conn.query("CALL sp_execute_market_fill(?)", [orderId]);
      });
    });
  } catch (err) {
    throw mapMysqlErrorToHttp(err);
  }
}

export async function rejectOrder(
  orderId: number,
  reason: string
): Promise<void> {
  try {
    await withDeadlockRetry(async () => {
      await withConnection(async (conn) => {
        await conn.query("CALL sp_reject_order(?, ?)", [
          orderId,
          reason.slice(0, 255),
        ]);
      });
    });
  } catch (err) {
    throw mapMysqlErrorToHttp(err);
  }
}

export async function placeOrder(params: {
  userId: number;
  stockId: number;
  side: "BUY" | "SELL";
  orderType: "MARKET" | "LIMIT";
  timeInForce: "DAY" | "GTC" | "IOC";
  quantity: number;
  limitPrice: number | null;
  engineHook?: (order: RowDataPacket) => Promise<{ handled: boolean } | null>;
}) {
  let orderId: number;
  try {
    orderId = await withDeadlockRetry(async () => {
      return withConnection(async (conn) => {
        await conn.query(
          "CALL sp_place_order(?, ?, ?, ?, ?, ?, ?, @oid, @ostatus, @omsg)",
          [
            params.userId,
            params.stockId,
            params.side,
            params.orderType,
            params.timeInForce,
            params.quantity,
            params.limitPrice,
          ]
        );
        const [outRows] = await conn.query<RowDataPacket[]>(
          "SELECT @oid AS oid, @ostatus AS ostatus, @omsg AS omsg"
        );
        return Number(outRows[0]?.oid);
      });
    });
  } catch (err) {
    throw mapMysqlErrorToHttp(err);
  }

  const order = await getOrderById(orderId);
  if (!order) {
    throw new HttpError(500, "Placed order could not be loaded");
  }

  let handledByEngine = false;
  if (order.price_source === "ENGINE" && params.engineHook) {
    const res = await params.engineHook(order);
    if (res?.handled) {
      handledByEngine = true;
    }
  }

  if (!handledByEngine) {
    const currP = Number(order.current_price);
    if (order.order_type === "MARKET") {
      await executeMarketFill(orderId);
    } else if (order.order_type === "LIMIT" && order.limit_price != null) {
      const limP = Number(order.limit_price);
      if (
        (order.side === "BUY" && limP >= currP) ||
        (order.side === "SELL" && limP <= currP)
      ) {
        if (order.side === "BUY") {
          await executeTrade({
            buyOrderId: orderId,
            sellOrderId: null,
            price: currP,
            quantity: Number(order.quantity),
          });
        } else {
          await executeTrade({
            buyOrderId: null,
            sellOrderId: orderId,
            price: currP,
            quantity: Number(order.quantity),
          });
        }
      } else if (order.time_in_force === "IOC") {
        await cancelOrder(params.userId, orderId);
      }
    }
  }

  return (await getOrderById(orderId)) ?? order;
}

export async function cancelOrder(
  userId: number,
  orderId: number,
  engineCancelHook?: (order: RowDataPacket) => Promise<void>
) {
  const existing = await getOrderById(orderId);
  if (!existing) {
    throw new HttpError(404, "Order not found");
  }
  if (Number(existing.user_id) !== userId) {
    throw new HttpError(403, "Not authorized to cancel this order");
  }

  if (engineCancelHook && existing.engine_order_id != null) {
    await engineCancelHook(existing).catch(() => undefined);
  }

  try {
    await withDeadlockRetry(async () => {
      await withConnection(async (conn) => {
        await conn.query("CALL sp_cancel_order(?, ?)", [userId, orderId]);
      });
    });
  } catch (err) {
    throw mapMysqlErrorToHttp(err);
  }

  return (await getOrderById(orderId)) ?? existing;
}

export async function checkFeedLimitOrders(
  stockId: number,
  newPrice: number
): Promise<number> {
  const openOrders = await withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT order_id, side, quantity, filled_quantity, limit_price
         FROM orders
        WHERE stock_id = ?
          AND order_type = 'LIMIT'
          AND status IN ('PENDING', 'PARTIAL')
          AND (
              (side = 'BUY' AND limit_price >= ?)
              OR (side = 'SELL' AND limit_price <= ?)
          )
        ORDER BY created_at ASC, order_id ASC`,
      [stockId, newPrice, newPrice]
    );
    return rows;
  });

  let filledCount = 0;
  for (const o of openOrders) {
    const rem = Number(o.quantity) - Number(o.filled_quantity);
    if (rem <= 0) continue;
    try {
      if (o.side === "BUY") {
        await executeTrade({
          buyOrderId: Number(o.order_id),
          sellOrderId: null,
          price: newPrice,
          quantity: rem,
        });
      } else {
        await executeTrade({
          buyOrderId: null,
          sellOrderId: Number(o.order_id),
          price: newPrice,
          quantity: rem,
        });
      }
      filledCount += 1;
    } catch {
      // Skip unfillable order (e.g., cancelled concurrently)
    }
  }
  return filledCount;
}

export async function stepFeedPrices(seedOffset = 0): Promise<{
  updated: number;
  filled_orders: number;
  ticks: Array<{ stock_id: number; ticker: string; price: number }>;
}> {
  const feedStocks = await withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT stock_id, ticker, tick_size, current_price, prev_close
         FROM stocks
        WHERE price_source = 'FEED' AND is_active = 1`
    );
    return rows;
  });

  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  let filledTotal = 0;
  const ticks: Array<{ stock_id: number; ticker: string; price: number }> = [];

  for (const row of feedStocks) {
    const sid = Number(row.stock_id);
    const tickSize = Number(row.tick_size || 0.05);
    const curr = Number(row.current_price);
    const anchor = Number(row.prev_close || curr);

    // Mean-reverting log-return step
    const theta = 0.03;
    const sigma = 0.0025;
    const drift = theta * ((anchor - curr) / Math.max(1.0, anchor));
    const u1 = Math.max(1e-12, Math.random());
    const u2 = Math.random();
    const z =
      Math.sqrt(-2 * Math.log(u1)) *
      Math.cos(2 * Math.PI * u2 + seedOffset * 0.01);
    const rawPrice = Math.max(tickSize, curr * Math.exp(drift + z * sigma));
    const newPrice =
      Math.round(Math.round(rawPrice / tickSize) * tickSize * 10000) / 10000;
    const qty = Math.round((10 + Math.random() * 240) * 100) / 100;

    await withConnection(async (conn) => {
      await conn.query("CALL sp_record_price_tick(?, ?, ?, ?, ?, ?)", [
        sid,
        null,
        newPrice,
        qty,
        now,
        null,
      ]);
    });

    const filled = await checkFeedLimitOrders(sid, newPrice);
    filledTotal += filled;
    ticks.push({ stock_id: sid, ticker: String(row.ticker), price: newPrice });
  }

  return {
    updated: ticks.length,
    filled_orders: filledTotal,
    ticks,
  };
}

export async function listUserOrders(params: {
  userId: number;
  status?: string | null;
  stockId?: number | null;
  limit?: number;
  offset?: number;
}) {
  const limit = params.limit ?? 50;
  const offset = params.offset ?? 0;
  const clauses = ["o.user_id = ?"];
  const args: Array<string | number> = [params.userId];

  if (params.status) {
    clauses.push("o.status = ?");
    args.push(params.status.toUpperCase());
  }
  if (params.stockId != null) {
    clauses.push("o.stock_id = ?");
    args.push(params.stockId);
  }

  const whereSql = clauses.join(" AND ");
  return withConnection(async (conn) => {
    const [cntRows] = await conn.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM orders o WHERE ${whereSql}`,
      args
    );
    const total = Number(cntRows[0]?.cnt ?? 0);

    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT o.*, s.ticker, s.price_source
         FROM orders o
        INNER JOIN stocks s ON s.stock_id = o.stock_id
        WHERE ${whereSql}
        ORDER BY o.created_at DESC, o.order_id DESC
        LIMIT ? OFFSET ?`,
      [...args, limit, offset]
    );

    return { items: rows, total, limit, offset };
  });
}

export async function listUserTransactions(params: {
  userId: number;
  stockId?: number | null;
  side?: string | null;
  fromTs?: string | null;
  toTs?: string | null;
  limit?: number;
  offset?: number;
}) {
  const limit = params.limit ?? 50;
  const offset = params.offset ?? 0;
  const clauses = ["user_id = ?"];
  const args: Array<string | number> = [params.userId];

  if (params.stockId != null) {
    clauses.push("stock_id = ?");
    args.push(params.stockId);
  }
  if (params.side) {
    clauses.push("side = ?");
    args.push(params.side.toUpperCase());
  }
  if (params.fromTs) {
    clauses.push("executed_at >= ?");
    args.push(params.fromTs);
  }
  if (params.toTs) {
    clauses.push("executed_at <= ?");
    args.push(params.toTs);
  }

  const whereSql = clauses.join(" AND ");
  return withConnection(async (conn) => {
    const [cntRows] = await conn.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM v_transaction_history WHERE ${whereSql}`,
      args
    );
    const total = Number(cntRows[0]?.cnt ?? 0);

    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT * FROM v_transaction_history
        WHERE ${whereSql}
        ORDER BY executed_at DESC, trade_id DESC
        LIMIT ? OFFSET ?`,
      [...args, limit, offset]
    );
    return { items: rows, total, limit, offset };
  });
}

export async function listRecentTrades(stockId?: number | null, limit = 50) {
  return withConnection(async (conn) => {
    if (stockId != null) {
      const [rows] = await conn.execute<RowDataPacket[]>(
        `SELECT t.trade_id, t.stock_id, s.ticker, t.run_id, t.price, t.quantity,
                t.executed_at, t.sim_ts_ns, t.buy_order_id, t.sell_order_id
           FROM trades t
          INNER JOIN stocks s ON s.stock_id = t.stock_id
          WHERE t.stock_id = ?
          ORDER BY t.executed_at DESC, t.trade_id DESC
          LIMIT ?`,
        [stockId, limit]
      );
      return rows;
    }

    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT t.trade_id, t.stock_id, s.ticker, t.run_id, t.price, t.quantity,
              t.executed_at, t.sim_ts_ns, t.buy_order_id, t.sell_order_id
         FROM trades t
        INNER JOIN stocks s ON s.stock_id = t.stock_id
        ORDER BY t.executed_at DESC, t.trade_id DESC
        LIMIT ?`,
      [limit]
    );
    return rows;
  });
}

export async function getPortfolioSummary(userId: number) {
  return withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      "SELECT * FROM v_user_portfolio_summary WHERE user_id = ? LIMIT 1",
      [userId]
    );
    if (!rows[0]) {
      throw new HttpError(404, "Portfolio not found");
    }
    return rows[0];
  });
}

export async function getPortfolioHoldings(userId: number) {
  return withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      "SELECT * FROM v_portfolio_holdings WHERE user_id = ? ORDER BY market_value DESC",
      [userId]
    );
    return rows;
  });
}

export async function getPortfolioHistory(userId: number, limit = 90) {
  const rows = await withConnection(async (conn) => {
    const [res] = await conn.execute<RowDataPacket[]>(
      `SELECT ps.snapshot_id, ps.snapshot_date, ps.cash_value, ps.holdings_value, ps.total_value
         FROM portfolio_snapshots ps
        INNER JOIN portfolios p ON p.portfolio_id = ps.portfolio_id
        WHERE p.user_id = ?
        ORDER BY ps.snapshot_date DESC
        LIMIT ?`,
      [userId, limit]
    );
    return res;
  });
  rows.reverse();
  return rows;
}

export async function getPortfolioAllocation(userId: number) {
  const summary = await getPortfolioSummary(userId);
  const holdings = await getPortfolioHoldings(userId);
  const totalEq = Number(summary.total_equity) || 1.0;

  const byStock = holdings
    .filter((h) => Number(h.quantity) > 0)
    .map((h) => ({
      ticker: String(h.ticker),
      company_name: String(h.company_name),
      sector_name: String(h.sector_name),
      market_value: Number(h.market_value),
      weight_pct: Math.round((Number(h.market_value) / totalEq) * 10000) / 100,
    }));

  const sectorMap = new Map<string, number>();
  for (const h of holdings) {
    if (Number(h.quantity) > 0) {
      const sec = String(h.sector_name);
      sectorMap.set(sec, (sectorMap.get(sec) ?? 0) + Number(h.market_value));
    }
  }

  const bySector = Array.from(sectorMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([sectorName, val]) => ({
      sector_name: sectorName,
      market_value: Math.round(val * 10000) / 10000,
      weight_pct: Math.round((val / totalEq) * 10000) / 100,
    }));

  return {
    total_equity: Number(summary.total_equity),
    cash_value: Number(summary.wallet_balance),
    cash_weight_pct:
      Math.round((Number(summary.wallet_balance) / totalEq) * 10000) / 100,
    by_stock: byStock,
    by_sector: bySector,
  };
}
