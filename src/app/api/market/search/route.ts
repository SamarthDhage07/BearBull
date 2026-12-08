import { NextRequest, NextResponse } from "next/server";
import { searchCompaniesAndStocks } from "@/db/repos/market";
import { handleApiError, parseQueryInt } from "@/lib/api-helpers";
import { HttpError } from "@/db/pool";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const q = (sp.get("q") || "").trim();
    if (!q) {
      throw new HttpError(400, "Query parameter 'q' is required");
    }
    const limit = parseQueryInt(sp.get("limit"), 20, 1, 100);
    const items = await searchCompaniesAndStocks(q, limit);
    return NextResponse.json({ query: q, items });
  } catch (err) {
    return handleApiError(err);
  }
}
