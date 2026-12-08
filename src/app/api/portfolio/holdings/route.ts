import { NextRequest, NextResponse } from "next/server";
import { getPortfolioHoldings } from "@/db/repos/trading";
import { handleApiError } from "@/lib/api-helpers";
import { getCurrentUser } from "@/lib/auth/session";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    const items = await getPortfolioHoldings(user.user_id);
    return NextResponse.json({ items });
  } catch (err) {
    return handleApiError(err);
  }
}
