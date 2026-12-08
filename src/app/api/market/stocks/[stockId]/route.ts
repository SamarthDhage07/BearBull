import { NextRequest, NextResponse } from "next/server";
import { getStockDetail } from "@/db/repos/market";
import { handleApiError, parseIntParam } from "@/lib/api-helpers";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ stockId: string }> }
) {
  try {
    const { stockId } = await context.params;
    const sid = parseIntParam(stockId, "stockId");
    return NextResponse.json(await getStockDetail(sid));
  } catch (err) {
    return handleApiError(err);
  }
}
