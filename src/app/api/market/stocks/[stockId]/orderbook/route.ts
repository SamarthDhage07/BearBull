import { NextRequest, NextResponse } from "next/server";
import { getOrderbookDepth } from "@/db/repos/market";
import { handleApiError, parseIntParam, parseQueryInt } from "@/lib/api-helpers";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ stockId: string }> }
) {
  try {
    const { stockId } = await context.params;
    const sid = parseIntParam(stockId, "stockId");
    const depth = parseQueryInt(req.nextUrl.searchParams.get("depth"), 15, 1, 50);
    return NextResponse.json(await getOrderbookDepth(sid, depth));
  } catch (err) {
    return handleApiError(err);
  }
}
