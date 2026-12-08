import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError } from "@/lib/api-helpers";
import type { ArchetypeKey } from "@/lib/engine/agents";
import { createOrLoadRun } from "@/lib/engine/runtime-store";
import { DEFAULT_AGENT_COUNTS } from "@/lib/engine/simulation";

const genomeInputSchema = z.object({
  name: z.string().default("run"),
  seed: z.number().int().default(42),
  symbol: z.string().default("BBX"),
  ticks: z.number().int().min(1).max(2000).default(600),
  initial_price: z.number().positive().default(100.0),
  matching_policy: z.enum(["price_time", "price_size"]).default("price_time"),
  agent_counts: z
    .record(z.number().int().min(0).max(500))
    .optional(),
  agent_params: z.record(z.record(z.unknown())).optional(),
  latency_config: z.record(z.record(z.number())).optional(),
  initial_steps: z.number().int().min(0).max(600).default(25),
  experiment_code: z.string().optional(),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const input = genomeInputSchema.parse(body);
    const entry = await createOrLoadRun(
      {
        name: input.name,
        seed: input.seed,
        symbol: input.symbol,
        ticks: input.ticks,
        initial_price: input.initial_price,
        matching_policy: input.matching_policy,
        agent_counts: (input.agent_counts as Partial<Record<ArchetypeKey, number>>) ?? DEFAULT_AGENT_COUNTS,
        agent_params: input.agent_params ?? {},
        latency_config: input.latency_config ?? {},
      },
      {
        runInitialTicks: input.initial_steps,
        experimentCode: input.experiment_code,
      }
    );

    return NextResponse.json({
      run_id: entry.runId,
      db_run_id: entry.dbRunId,
      genome_hash: entry.sim.genome.genomeHash(),
      status: entry.sim.tick >= entry.sim.genome.ticks ? "completed" : "running",
      symbol: entry.sim.genome.symbol,
      agent_total: entry.sim.agents.length,
      tick: entry.sim.tick,
      snapshot: entry.sim.snapshot(),
      leaderboard: entry.sim.getAgentLeaderboard().slice(0, 10),
      regime: entry.sim.regime,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
