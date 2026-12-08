import { NextRequest, NextResponse } from "next/server";
import { listUserTransactions } from "@/db/repos/trading";
import { handleApiError, parseQueryInt } from "@/lib/api-helpers";
import { getCurrentUser } from "@/lib/auth/session";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    const sp = req.nextUrl.searchParams;
    const stockIdRaw = sp.get("stock_id");
    const stockId = stockIdRaw ? Number(stockIdRaw) : null;
    const side = sp.get("side");
    const fromTs = sp.get("from");
    const toTs = sp.get("to");
    const limit = parseQueryInt(sp.get("limit"), 50, 1, 200);
    const offset = parseQueryInt(sp.get("offset"), 0, 0, 100000);

    return NextResponse.json(
      await listUserTransactions({
        userId: user.user_id,
        stockId: Number.isFinite(stockId) && stockId! > 0 ? stockId : null,
        side,
        fromTs,
        toTs,
        limit,
        offset,
      })
    );
  } catch (err) {
    return handleApiError(err);
  }
}
