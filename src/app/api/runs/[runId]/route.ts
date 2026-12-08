import { NextRequest, NextResponse } from "next/server";
import { getSimulationRunDetail } from "@/db/repos/runs";
import { handleApiError, parseIntParam } from "@/lib/api-helpers";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  try {
    const { runId } = await context.params;
    const rid = parseIntParam(runId, "runId");
    return NextResponse.json(await getSimulationRunDetail(rid));
  } catch (err) {
    return handleApiError(err);
  }
}
