import { NextRequest, NextResponse } from "next/server";
import { HttpError } from "@/db/pool";
import { handleApiError, parseQueryInt } from "@/lib/api-helpers";
import { getRunEntry } from "@/lib/engine/runtime-store";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  try {
    const { runId } = await context.params;
    const entry = await getRunEntry(runId);
    if (!entry) {
      throw new HttpError(404, "Experiment not found");
    }
    const limit = parseQueryInt(req.nextUrl.searchParams.get("limit"), 50, 1, 200);
    return NextResponse.json({
      run_id: runId,
      events_count: entry.sim.causalDag.length,
      dag_records: entry.sim.causalDag.slice(-limit),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
