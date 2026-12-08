import { NextRequest, NextResponse } from "next/server";
import { getTopMovers } from "@/db/repos/market";
import { handleApiError, parseQueryInt } from "@/lib/api-helpers";

export async function GET(req: NextRequest) {
  try {
    const limit = parseQueryInt(req.nextUrl.searchParams.get("limit"), 5, 1, 50);
    return NextResponse.json(await getTopMovers(limit));
  } catch (err) {
    return handleApiError(err);
  }
}
