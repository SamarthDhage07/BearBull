import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, parseQueryInt } from "@/lib/api-helpers";
import type { ArchetypeKey } from "@/lib/engine/agents";
import {
  DEFAULT_AGENT_COUNTS,
  ExperimentGenome,
  MonteCarloRunner,
} from "@/lib/engine/simulation";

const mcSchema = z.object({
  name: z.string().default("monte_carlo"),
  seed: z.number().int().default(42),
  symbol: z.string().default("BBX"),
  ticks: z.number().int().min(20).max(500).default(200),
  agent_counts: z.record(z.number().int().min(0).max(500)).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const nTrials = parseQueryInt(
      req.nextUrl.searchParams.get("n_trials"),
      20,
      5,
      50
    );
    const body = await req.json().catch(() => ({}));
    const input = mcSchema.parse(body);

    const genome = new ExperimentGenome({
      name: input.name,
      seed: input.seed,
      symbol: input.symbol,
      ticks: input.ticks,
      agent_counts:
        (input.agent_counts as Partial<Record<ArchetypeKey, number>>) ??
        DEFAULT_AGENT_COUNTS,
    });

    const result = MonteCarloRunner.runSuite(genome, nTrials);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
