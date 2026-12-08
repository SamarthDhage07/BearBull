import { NextRequest, NextResponse } from "next/server";
import { getStockHistory } from "@/db/repos/market";
import { handleApiError, parseIntParam, parseQueryInt } from "@/lib/api-helpers";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ stockId: string }> }
) {
  try {
    const { stockId } = await context.params;
    const sid = parseIntParam(stockId, "stockId");
    const sp = req.nextUrl.searchParams;
    const interval = sp.get("interval") || "1D";
    const fromTs = sp.get("from");
    const toTs = sp.get("to");
    const limit = parseQueryInt(sp.get("limit"), 365, 1, 2000);
    return NextResponse.json(
      await getStockHistory(sid, interval, fromTs, toTs, limit)
    );
  } catch (err) {
    return handleApiError(err);
  }
}
