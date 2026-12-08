import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { HttpError } from "@/db/pool";
import { handleApiError } from "@/lib/api-helpers";
import { stepRunAndPersist } from "@/lib/engine/runtime-store";

const stepSchema = z.object({
  steps: z.number().int().min(1).max(200).default(1),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  try {
    const { runId } = await context.params;
    const body = await req.json().catch(() => ({}));
    const { steps } = stepSchema.parse(body);

    const res = await stepRunAndPersist(runId, steps);
    if (!res) {
      throw new HttpError(404, "Experiment run not found");
    }
    const { entry, records } = res;
    const last = records[records.length - 1];
    return NextResponse.json({
      run_id: runId,
      tick: entry.sim.tick,
      regime: entry.sim.regime,
      fundamental: entry.sim.fundamentalValue,
      record: last,
      snapshot: entry.sim.snapshot(),
      leaderboard: entry.sim.getAgentLeaderboard().slice(0, 10),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
