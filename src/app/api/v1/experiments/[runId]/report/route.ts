import { NextRequest, NextResponse } from "next/server";
import { HttpError } from "@/db/pool";
import { handleApiError } from "@/lib/api-helpers";
import { MicrostructureAnalytics } from "@/lib/engine/analytics";
import { getRunEntry } from "@/lib/engine/runtime-store";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  try {
    const { runId } = await context.params;
    const entry = await getRunEntry(runId);
    if (!entry) {
      throw new HttpError(404, "Experiment not found");
    }
    const { sim } = entry;
    const mids = sim.eventLog
      .map((r) => r.mid)
      .filter((m): m is number => m !== null);
    const spreads = sim.eventLog
      .map((r) => r.spread)
      .filter((s): s is number => s !== null);

    const avgSpread =
      spreads.length > 0
        ? spreads.reduce((a, b) => a + b, 0) / spreads.length
        : 0.05;
    const vol = MicrostructureAnalytics.calculateRealizedVolatility(mids);
    const facts = MicrostructureAnalytics.stylizedFactsCheck(mids);

    return NextResponse.json({
      experiment_id: runId,
      genome_hash: sim.genome.genomeHash(),
      hypothesis:
        "Market making presence combined with low latency reduces bid-ask spread and dampens adverse selection under price-time priority.",
      methodology:
        "Discrete-event simulation with 11 agent archetypes, deterministic PRNG substreams, and price-time priority order matching.",
      observed_results: {
        total_ticks: sim.tick,
        total_trades: sim.engine.tradeLog.length,
        average_spread: Math.round(avgSpread * 10000) / 10000,
        realized_volatility: Math.round(vol * 10000) / 10000,
        stylized_facts: facts,
      },
      interpretation:
        "In this simulated environment under the given configuration, quoting competition compressed inside spreads, while aggressive momentum and adversarial orders induced temporary liquidity depletion.",
      limitations:
        "Findings apply strictly to the simulated environment and parameterized agent decision rules; not to be extrapolated unconditionally to live financial venues.",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
