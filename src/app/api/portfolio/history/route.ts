import { NextRequest, NextResponse } from "next/server";
import { getPortfolioHistory } from "@/db/repos/trading";
import { handleApiError, parseQueryInt } from "@/lib/api-helpers";
import { getCurrentUser } from "@/lib/auth/session";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    const limit = parseQueryInt(req.nextUrl.searchParams.get("limit"), 90, 1, 365);
    const items = await getPortfolioHistory(user.user_id, limit);
    return NextResponse.json({ items });
  } catch (err) {
    return handleApiError(err);
  }
}
