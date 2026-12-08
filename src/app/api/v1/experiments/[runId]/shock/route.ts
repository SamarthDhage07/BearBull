import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { HttpError } from "@/db/pool";
import { handleApiError } from "@/lib/api-helpers";
import { injectShockAndPersist } from "@/lib/engine/runtime-store";

const shockSchema = z.object({
  shock_type: z
    .enum([
      "flash_crash",
      "liquidity_crisis",
      "volatility_spike",
      "negative_news",
      "positive_news",
    ])
    .default("flash_crash"),
  magnitude: z.number().positive().max(10).default(1.0),
  duration_ticks: z.number().int().min(1).max(500).default(40),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  try {
    const { runId } = await context.params;
    const payload = shockSchema.parse(await req.json());
    const entry = await injectShockAndPersist(
      runId,
      payload.shock_type,
      payload.magnitude,
      payload.duration_ticks
    );
    if (!entry) {
      throw new HttpError(404, "Experiment run not found");
    }
    return NextResponse.json({
      status: "shock_injected",
      shock_type: payload.shock_type,
      regime: entry.sim.regime,
      at_tick: entry.sim.tick,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
