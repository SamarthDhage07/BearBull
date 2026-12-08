import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { HttpError } from "@/db/pool";
import { handleApiError } from "@/lib/api-helpers";
import type { ArchetypeKey } from "@/lib/engine/agents";
import { createOrLoadRun, getRunEntry } from "@/lib/engine/runtime-store";

const cfSchema = z.object({
  field: z.string().min(1),
  new_value: z.union([z.string(), z.number()]),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  try {
    const { runId } = await context.params;
    const parent = await getRunEntry(runId);
    if (!parent) {
      throw new HttpError(404, "Parent run not found");
    }

    const cf = cfSchema.parse(await req.json());
    const g = parent.sim.genome;
    const newCounts = { ...g.agent_counts };
    let seed = g.seed;
    let initialPrice = g.initial_price;
    let matchingPolicy = g.matching_policy;
    let ticks = g.ticks;

    if (cf.field === "seed") seed = Number(cf.new_value);
    else if (cf.field === "initial_price") initialPrice = Number(cf.new_value);
    else if (cf.field === "ticks") ticks = Number(cf.new_value);
    else if (cf.field === "matching_policy") {
      matchingPolicy =
        cf.new_value === "price_size" ? "price_size" : "price_time";
    } else if (cf.field in newCounts || cf.field in g.agent_counts) {
      newCounts[cf.field as ArchetypeKey] = Math.max(0, Number(cf.new_value));
    }

    const cfEntry = await createOrLoadRun(
      {
        name: `${g.name}_cf`,
        seed,
        symbol: g.symbol,
        ticks: Math.min(ticks, 200),
        initial_price: initialPrice,
        matching_policy: matchingPolicy,
        agent_counts: newCounts,
        agent_params: g.agent_params,
        latency_config: g.latency_config,
        parent_genome_hash: g.genomeHash(),
        changed_field: `${cf.field} -> ${cf.new_value}`,
      },
      { runInitialTicks: Math.min(ticks, 120) }
    );

    const parentMids = parent.sim.eventLog
      .map((r) => r.mid)
      .filter((m): m is number => m !== null);
    const cfMids = cfEntry.sim.eventLog
      .map((r) => r.mid)
      .filter((m): m is number => m !== null);

    const mean = (arr: number[]) =>
      arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;

    return NextResponse.json({
      cf_run_id: cfEntry.runId,
      parent_genome_hash: g.genomeHash(),
      cf_genome_hash: cfEntry.sim.genome.genomeHash(),
      changed_field: `${cf.field} -> ${cf.new_value}`,
      confounds_controlled: [
        "pinned_prng_substreams",
        "pinned_event_schedule",
        "pinned_engine_version",
      ],
      comparison: {
        parent_avg_mid: Math.round(mean(parentMids) * 1000) / 1000,
        cf_avg_mid: Math.round(mean(cfMids) * 1000) / 1000,
        parent_trades: parent.sim.engine.tradeLog.length,
        cf_trades: cfEntry.sim.engine.tradeLog.length,
        parent_spread: parent.sim.snapshot().spread ?? 0.05,
        cf_spread: cfEntry.sim.snapshot().spread ?? 0.05,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
