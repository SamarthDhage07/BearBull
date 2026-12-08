import { NextRequest, NextResponse } from "next/server";
import { getStockAnalytics } from "@/db/repos/analytics-admin";
import { handleApiError, parseIntParam } from "@/lib/api-helpers";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ stockId: string }> }
) {
  try {
    const { stockId } = await context.params;
    const sid = parseIntParam(stockId, "stockId");
    const sp = req.nextUrl.searchParams;
    const interval = sp.get("interval") || "1D";
    return NextResponse.json(
      await getStockAnalytics(sid, interval, sp.get("from"), sp.get("to"))
    );
  } catch (err) {
    return handleApiError(err);
  }
}
