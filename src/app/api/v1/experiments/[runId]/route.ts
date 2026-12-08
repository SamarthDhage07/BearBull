import { NextRequest, NextResponse } from "next/server";
import { HttpError } from "@/db/pool";
import { handleApiError } from "@/lib/api-helpers";
import { getRunEntry } from "@/lib/engine/runtime-store";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  try {
    const { runId } = await context.params;
    const entry = await getRunEntry(runId);
    if (!entry) {
      throw new HttpError(404, "Experiment run not found");
    }
    const { sim } = entry;
    return NextResponse.json({
      run_id: runId,
      db_run_id: entry.dbRunId,
      genome_hash: sim.genome.genomeHash(),
      tick: sim.tick,
      total_ticks: sim.genome.ticks,
      regime: sim.regime,
      fundamental: sim.fundamentalValue,
      snapshot: sim.snapshot(),
      trade_count: sim.engine.tradeLog.length,
      agents_count: sim.agents.length,
      leaderboard: sim.getAgentLeaderboard(),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
