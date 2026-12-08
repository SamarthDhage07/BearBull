import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getDbConfig } from "../config";
import { HttpError, withConnection, withTransaction } from "../pool";

export async function listSimulationRuns(limit = 50, offset = 0) {
  return withConnection(async (conn) => {
    const [cntRows] = await conn.execute<RowDataPacket[]>(
      "SELECT COUNT(*) AS cnt FROM simulation_runs"
    );
    const total = Number(cntRows[0]?.cnt ?? 0);

    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT run_id, external_run_id, experiment_code, genome_hash, seed,
              status, started_at, ended_at, ticks_processed
         FROM simulation_runs
        ORDER BY started_at DESC, run_id DESC
        LIMIT ? OFFSET ?`,
      [limit, offset]
    );
    return { items: rows, total, limit, offset };
  });
}

export async function getSimulationRunDetail(runId: number) {
  return withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      "SELECT * FROM simulation_runs WHERE run_id = ? LIMIT 1",
      [runId]
    );
    if (!rows[0]) {
      throw new HttpError(404, "Simulation run not found");
    }
    const [leaderboard] = await conn.execute<RowDataPacket[]>(
      "SELECT * FROM v_leaderboard_agents WHERE run_id = ? ORDER BY rank_pos ASC",
      [runId]
    );
    return { run: rows[0], agent_leaderboard: leaderboard };
  });
}

export async function getSimulationRunByExternalId(externalRunId: string) {
  return withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      "SELECT * FROM simulation_runs WHERE external_run_id = ? LIMIT 1",
      [externalRunId]
    );
    return rows[0] ?? null;
  });
}

export async function persistSimulationRun(params: {
  externalRunId: string;
  experimentCode?: string | null;
  genomeHash: string;
  seed: number;
  configJson: string;
  symbol: string;
  ticksProcessed: number;
  status?: "RUNNING" | "COMPLETED" | "ABORTED";
  agents: Array<{
    agent_id: string;
    archetype: string;
    cash: number;
    inventory: number;
    unrealized_pnl: number;
    realized_pnl: number;
  }>;
  finalMid: number;
  shocks?: Array<{
    type: string;
    magnitude: number;
    start_tick: number;
  }>;
  priceTicks?: Array<{
    tick: number;
    mid: number;
    volume: number;
  }>;
}): Promise<number | null> {
  if (!getDbConfig().dbEnabled) return null;

  try {
    return await withTransaction(async (conn) => {
      const [stockRows] = await conn.execute<RowDataPacket[]>(
        "SELECT stock_id FROM stocks WHERE ticker = ? LIMIT 1",
        [params.symbol.toUpperCase()]
      );
      const stockId = stockRows[0]?.stock_id ? Number(stockRows[0].stock_id) : null;

      const [runRes] = await conn.execute<ResultSetHeader>(
        `INSERT INTO simulation_runs (
          external_run_id, experiment_code, genome_hash, seed, config_json, status, ticks_processed, ended_at
        ) VALUES (?, ?, ?, ?, CAST(? AS JSON), ?, ?, CURRENT_TIMESTAMP(6))`,
        [
          params.externalRunId,
          params.experimentCode ?? null,
          params.genomeHash,
          params.seed,
          params.configJson,
          params.status ?? "COMPLETED",
          params.ticksProcessed,
        ]
      );
      const dbRunId = runRes.insertId;

      const [typeRows] = await conn.execute<RowDataPacket[]>(
        "SELECT agent_type_id, name FROM agent_types"
      );
      const typeMap = new Map<string, number>(
        typeRows.map((r) => [String(r.name), Number(r.agent_type_id)])
      );

      const simTsNs = params.ticksProcessed * 1_000_000;
      for (const ag of params.agents) {
        const atId = typeMap.get(ag.archetype);
        if (!atId) continue;

        const uname = `ag_${dbRunId}_${ag.agent_id}`.slice(0, 64);
        const email = `${uname}@agent.bearbull.local`;
        const [uRes] = await conn.execute<ResultSetHeader>(
          "INSERT INTO users (username, email, password_hash, role, is_active) VALUES (?, ?, 'AGENT_NO_LOGIN', 'AGENT', 1)",
          [uname, email]
        );
        const agUid = uRes.insertId;

        const [aRes] = await conn.execute<ResultSetHeader>(
          "INSERT INTO agents (user_id, agent_type_id, display_name, run_id) VALUES (?, ?, ?, ?)",
          [agUid, atId, ag.agent_id, dbRunId]
        );
        const agDbId = aRes.insertId;

        const equity = Math.round((ag.cash + ag.inventory * params.finalMid) * 10000) / 10000;
        await conn.execute(
          `INSERT INTO agent_pnl_snapshots (
            run_id, agent_id, sim_ts_ns, cash, inventory, equity, realized_pnl, unrealized_pnl
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            dbRunId,
            agDbId,
            simTsNs,
            ag.cash,
            ag.inventory,
            equity,
            ag.realized_pnl,
            ag.unrealized_pnl,
          ]
        );
      }

      const shockMap: Record<string, string> = {
        flash_crash: "FLASH_CRASH",
        liquidity_crisis: "LIQUIDITY_CRISIS",
        volatility_spike: "VOL_SPIKE",
        negative_news: "NEWS_JUMP",
        positive_news: "NEWS_JUMP",
      };
      for (const sh of params.shocks ?? []) {
        await conn.execute(
          `INSERT INTO market_events (run_id, stock_id, event_type, magnitude, details, sim_ts_ns)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            dbRunId,
            stockId,
            shockMap[sh.type] ?? "NEWS_JUMP",
            sh.magnitude,
            `${sh.type} at tick ${sh.start_tick}`,
            sh.start_tick * 1_000_000,
          ]
        );
      }

      if (stockId && params.priceTicks && params.priceTicks.length > 0) {
        const lastTick = params.priceTicks[params.priceTicks.length - 1];
        const nowStr = new Date().toISOString().slice(0, 19).replace("T", " ");
        await conn.query("CALL sp_record_price_tick(?, ?, ?, ?, ?, ?)", [
          stockId,
          dbRunId,
          lastTick.mid,
          lastTick.volume,
          nowStr,
          lastTick.tick * 1_000_000,
        ]);
      }

      return dbRunId;
    });
  } catch {
    return null;
  }
}

export async function recordMarketEvent(params: {
  runId?: number | null;
  stockId?: number | null;
  eventType:
    | "FLASH_CRASH"
    | "LIQUIDITY_CRISIS"
    | "VOL_SPIKE"
    | "NEWS_JUMP"
    | "CIRCUIT_BREAKER"
    | "HALT";
  magnitude: number;
  details: string;
  simTsNs?: number | null;
}): Promise<void> {
  if (!getDbConfig().dbEnabled) return;
  await withTransaction(async (conn) => {
    await conn.execute(
      `INSERT INTO market_events (run_id, stock_id, event_type, magnitude, details, sim_ts_ns)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        params.runId ?? null,
        params.stockId ?? null,
        params.eventType,
        params.magnitude,
        params.details.slice(0, 255),
        params.simTsNs ?? null,
      ]
    );
  }).catch(() => undefined);
}
