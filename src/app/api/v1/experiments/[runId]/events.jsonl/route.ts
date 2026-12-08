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
      throw new HttpError(404, "Experiment not found");
    }
    const body = entry.sim.eventLog.map((r) => JSON.stringify(r)).join("\n");
    return new NextResponse(body, {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
