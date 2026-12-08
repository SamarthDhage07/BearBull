import { NextRequest, NextResponse } from "next/server";
import { getAgentLeaderboard } from "@/db/repos/analytics-admin";
import { handleApiError, parseQueryInt } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const runIdRaw = sp.get("run_id");
    const runId = runIdRaw ? Number(runIdRaw) : null;
    const limit = parseQueryInt(sp.get("limit"), 50, 1, 200);
    const offset = parseQueryInt(sp.get("offset"), 0, 0, 100000);
    return NextResponse.json(
      await getAgentLeaderboard(
        Number.isFinite(runId) && runId! > 0 ? runId : null,
        limit,
        offset
      )
    );
  } catch (err) {
    return handleApiError(err);
  }
}
