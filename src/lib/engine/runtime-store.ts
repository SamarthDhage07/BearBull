import crypto from "crypto";
import type { RowDataPacket } from "mysql2/promise";
import { getDbConfig } from "@/db/config";
import { withConnection, withTransaction } from "@/db/pool";
import { getWalletSummary } from "@/db/repos/auth-wallet";
import { persistSimulationRun, recordMarketEvent } from "@/db/repos/runs";
import {
  executeTrade,
  getOrderById,
  rejectOrder,
} from "@/db/repos/trading";
import { ExperimentGenome, Simulation, type ShockType } from "./simulation";

interface ActiveRunEntry {
  runId: string;
  dbRunId: number | null;
  sim: Simulation;
}

const globalSimStore = globalThis as typeof globalThis & {
  __bearbullRuns?: Map<string, ActiveRunEntry>;
  __bearbullBySymbol?: Map<string, ActiveRunEntry>;
  __bearbullOrderMap?: Map<string, number>;
};

if (!globalSimStore.__bearbullRuns) {
  globalSimStore.__bearbullRuns = new Map();
}
if (!globalSimStore.__bearbullBySymbol) {
  globalSimStore.__bearbullBySymbol = new Map();
}
if (!globalSimStore.__bearbullOrderMap) {
  globalSimStore.__bearbullOrderMap = new Map();
}

export function getActiveRunsMap() {
  return globalSimStore.__bearbullRuns!;
}

export async function createOrLoadRun(
  partial?: Partial<ConstructorParameters<typeof ExperimentGenome>[0]>,
  options?: { runInitialTicks?: number; experimentCode?: string }
): Promise<ActiveRunEntry> {
  const runId = crypto.randomBytes(4).toString("hex");
  const genome = new ExperimentGenome(partial);
  const sim = new Simulation(genome);

  const initialTicks = options?.runInitialTicks ?? 20;
  if (initialTicks > 0) {
    sim.run(Math.min(initialTicks, genome.ticks));
  }

  const snap = sim.snapshot();
  const finalMid = snap.mid ?? genome.initial_price;

  let dbRunId: number | null = null;
  if (getDbConfig().dbEnabled) {
    dbRunId = await persistSimulationRun({
      externalRunId: runId,
      experimentCode: options?.experimentCode ?? null,
      genomeHash: genome.genomeHash(),
      seed: genome.seed,
      configJson: genome.toJSON(),
      symbol: genome.symbol,
      ticksProcessed: sim.tick,
      status: sim.tick >= genome.ticks ? "COMPLETED" : "RUNNING",
      agents: sim.getAgentLeaderboard(),
      finalMid,
      shocks: sim.shockHistory.map((s) => ({
        type: s.type,
        magnitude: s.magnitude,
        start_tick: s.start_tick,
      })),
      priceTicks: sim.eventLog
        .filter((r) => r.mid !== null)
        .slice(-1)
        .map((r) => ({
          tick: r.tick,
          mid: r.mid!,
          volume: r.trades.reduce((s, t) => s + t.quantity, 0),
        })),
    });
  }

  const entry: ActiveRunEntry = { runId, dbRunId, sim };
  globalSimStore.__bearbullRuns!.set(runId, entry);
  globalSimStore.__bearbullBySymbol!.set(genome.symbol.toUpperCase(), entry);
  return entry;
}

export async function getRunEntry(runId: string): Promise<ActiveRunEntry | null> {
  const cached = globalSimStore.__bearbullRuns!.get(runId);
  if (cached) return cached;

  // Serverless cold-start fallback: reconstruct deterministically from MySQL simulation_runs
  if (!getDbConfig().dbEnabled) return null;
  try {
    const row = await withConnection(async (conn) => {
      const [rows] = await conn.execute<RowDataPacket[]>(
        "SELECT * FROM simulation_runs WHERE external_run_id = ? LIMIT 1",
        [runId]
      );
      return rows[0] ?? null;
    });
    if (!row || !row.config_json) return null;

    const cfg =
      typeof row.config_json === "string"
        ? JSON.parse(row.config_json)
        : row.config_json;
    const genome = new ExperimentGenome(cfg);
    const sim = new Simulation(genome);

    const [evRows] = await withConnection(async (conn) => {
      return conn.execute<RowDataPacket[]>(
        "SELECT event_type, magnitude, sim_ts_ns FROM market_events WHERE run_id = ? ORDER BY event_id ASC",
        [row.run_id]
      );
    });

    const ticksToReplay = Math.max(0, Number(row.ticks_processed ?? 0));
    const shockByTick = new Map<number, { type: ShockType; magnitude: number }>();
    const reverseShockMap: Record<string, ShockType> = {
      FLASH_CRASH: "flash_crash",
      LIQUIDITY_CRISIS: "liquidity_crisis",
      VOL_SPIKE: "volatility_spike",
      NEWS_JUMP: "negative_news",
    };
    for (const ev of evRows) {
      const tIdx = Math.floor(Number(ev.sim_ts_ns ?? 0) / 1_000_000);
      shockByTick.set(tIdx, {
        type: reverseShockMap[String(ev.event_type)] ?? "volatility_spike",
        magnitude: Number(ev.magnitude ?? 1.0),
      });
    }

    for (let i = 0; i < ticksToReplay; i++) {
      const sh = shockByTick.get(i);
      if (sh) sim.injectShock(sh.type, sh.magnitude, 40);
      sim.step();
    }

    const entry: ActiveRunEntry = {
      runId,
      dbRunId: Number(row.run_id),
      sim,
    };
    globalSimStore.__bearbullRuns!.set(runId, entry);
    globalSimStore.__bearbullBySymbol!.set(genome.symbol.toUpperCase(), entry);
    return entry;
  } catch {
    return null;
  }
}

export async function stepRunAndPersist(
  runId: string,
  steps = 1
): Promise<{ entry: ActiveRunEntry; records: ReturnType<Simulation["step"]>[] } | null> {
  const entry = await getRunEntry(runId);
  if (!entry) return null;

  const records = [];
  const count = Math.max(1, Math.min(200, steps));
  for (let i = 0; i < count; i++) {
    records.push(entry.sim.step());
  }

  if (entry.dbRunId && getDbConfig().dbEnabled) {
    const status =
      entry.sim.tick >= entry.sim.genome.ticks ? "COMPLETED" : "RUNNING";
    await withTransaction(async (conn) => {
      await conn.execute(
        `UPDATE simulation_runs
            SET ticks_processed = ?,
                status = ?,
                ended_at = IF(? = 'COMPLETED', CURRENT_TIMESTAMP(6), ended_at)
          WHERE run_id = ?`,
        [entry.sim.tick, status, status, entry.dbRunId]
      );
    }).catch(() => undefined);
  }

  return { entry, records };
}

export async function injectShockAndPersist(
  runId: string,
  shockType: ShockType,
  magnitude: number,
  durationTicks: number
): Promise<ActiveRunEntry | null> {
  const entry = await getRunEntry(runId);
  if (!entry) return null;
  entry.sim.injectShock(shockType, magnitude, durationTicks);

  if (entry.dbRunId && getDbConfig().dbEnabled) {
    const shockMap: Record<ShockType, "FLASH_CRASH" | "LIQUIDITY_CRISIS" | "VOL_SPIKE" | "NEWS_JUMP"> = {
      flash_crash: "FLASH_CRASH",
      liquidity_crisis: "LIQUIDITY_CRISIS",
      volatility_spike: "VOL_SPIKE",
      negative_news: "NEWS_JUMP",
      positive_news: "NEWS_JUMP",
    };
    await recordMarketEvent({
      runId: entry.dbRunId,
      eventType: shockMap[shockType],
      magnitude,
      details: `${shockType} at tick ${entry.sim.tick}`,
      simTsNs: entry.sim.tick * 1_000_000,
    });
  }
  return entry;
}

/**
 * Path A HumanProxy hook: routes ENGINE-sourced orders (e.g. BBX) through active MatchingEngine + RiskEngine.
 */
export async function submitHumanOrderToActiveEngine(
  order: RowDataPacket
): Promise<{ handled: boolean; rejected?: boolean; engine_order_id?: number } | null> {
  const symbol = String(order.ticker).toUpperCase();
  const entry = globalSimStore.__bearbullBySymbol!.get(symbol);
  if (!entry) return null;

  const { sim, dbRunId } = entry;
  const side = order.side === "BUY" ? "buy" : "sell";
  const orderType = order.order_type === "MARKET" ? "market" : "limit";
  const qty = Number(order.quantity);
  const limP = order.limit_price != null ? Number(order.limit_price) : null;
  const proxyId = `human_${order.user_id}`;

  const wallet = await getWalletSummary(Number(order.user_id));
  const riskRes = sim.riskEngine.validateOrder({
    agentId: proxyId,
    side,
    orderType,
    qty,
    price: limP ?? Number(order.current_price),
    currentInventory: 0.0,
    currentCash: Number(wallet.balance),
  });

  if (!riskRes.passed) {
    await rejectOrder(
      Number(order.order_id),
      riskRes.reason || riskRes.rejectionCode || "Risk rejected"
    );
    return { handled: true, rejected: true };
  }

  const { order: placed, trades } = sim.engine.submitOrder(
    symbol,
    proxyId,
    side,
    orderType,
    qty,
    limP
  );

  if (dbRunId != null) {
    await withTransaction(async (conn) => {
      await conn.execute(
        "UPDATE orders SET run_id = ?, engine_order_id = ? WHERE order_id = ?",
        [dbRunId, placed.orderId, Number(order.order_id)]
      );
    }).catch(() => undefined);
    globalSimStore.__bearbullOrderMap!.set(
      `${dbRunId}:${placed.orderId}`,
      Number(order.order_id)
    );
  }

  const simTsNs = sim.tick * 1_000_000;
  for (const t of trades) {
    const buyDbOid =
      dbRunId != null
        ? globalSimStore.__bearbullOrderMap!.get(`${dbRunId}:${t.buyOrderId}`) ??
          (side === "buy" ? Number(order.order_id) : null)
        : side === "buy"
        ? Number(order.order_id)
        : null;
    const sellDbOid =
      dbRunId != null
        ? globalSimStore.__bearbullOrderMap!.get(`${dbRunId}:${t.sellOrderId}`) ??
          (side === "sell" ? Number(order.order_id) : null)
        : side === "sell"
        ? Number(order.order_id)
        : null;

    if (buyDbOid !== null || sellDbOid !== null) {
      await executeTrade({
        buyOrderId: buyDbOid,
        sellOrderId: sellDbOid,
        price: t.price,
        quantity: t.quantity,
        runId: dbRunId,
        simTsNs,
      });
    }
  }

  if (
    order.order_type === "MARKET" ||
    (order.time_in_force === "IOC" && placed.remaining > 1e-9)
  ) {
    if (placed.remaining > 1e-9) {
      sim.engine.cancelOrder(symbol, placed.orderId);
      const updated = await getOrderById(Number(order.order_id));
      if (updated && (updated.status === "PENDING" || updated.status === "PARTIAL")) {
        if (Number(updated.filled_quantity) === 0) {
          await rejectOrder(
            Number(order.order_id),
            "No liquidity available in engine book"
          );
        } else {
          await withConnection(async (conn) => {
            await conn.query("CALL sp_cancel_order(?, ?)", [
              Number(order.user_id),
              Number(order.order_id),
            ]);
          });
        }
      }
    }
  }

  return { handled: true, engine_order_id: placed.orderId };
}

export async function cancelHumanOrderInActiveEngine(
  order: RowDataPacket
): Promise<void> {
  if (order.engine_order_id == null) return;
  const entry = globalSimStore.__bearbullBySymbol!.get(
    String(order.ticker).toUpperCase()
  );
  if (entry) {
    entry.sim.engine.cancelOrder(entry.sim.genome.symbol, Number(order.engine_order_id));
  }
}
