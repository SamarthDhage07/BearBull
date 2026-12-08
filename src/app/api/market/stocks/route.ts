import { NextRequest, NextResponse } from "next/server";
import { listStocks } from "@/db/repos/market";
import { handleApiError, parseQueryInt } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const limit = parseQueryInt(sp.get("limit"), 100, 1, 200);
    const offset = parseQueryInt(sp.get("offset"), 0, 0, 100000);
    return NextResponse.json(await listStocks(limit, offset));
  } catch (err) {
    return handleApiError(err);
  }
}
