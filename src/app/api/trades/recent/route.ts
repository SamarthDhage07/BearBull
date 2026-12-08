import { NextRequest, NextResponse } from "next/server";
import { listRecentTrades } from "@/db/repos/trading";
import { handleApiError, parseQueryInt } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const stockIdRaw = sp.get("stock_id");
    const stockId = stockIdRaw ? Number(stockIdRaw) : null;
    const limit = parseQueryInt(sp.get("limit"), 50, 1, 200);
    const items = await listRecentTrades(
      Number.isFinite(stockId) && stockId! > 0 ? stockId : null,
      limit
    );
    return NextResponse.json({ items });
  } catch (err) {
    return handleApiError(err);
  }
}
