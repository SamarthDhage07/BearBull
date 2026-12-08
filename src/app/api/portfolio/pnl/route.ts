import { NextRequest, NextResponse } from "next/server";
import { getPortfolioHoldings, getPortfolioSummary } from "@/db/repos/trading";
import { handleApiError } from "@/lib/api-helpers";
import { getCurrentUser } from "@/lib/auth/session";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    const [summary, holdings] = await Promise.all([
      getPortfolioSummary(user.user_id),
      getPortfolioHoldings(user.user_id),
    ]);
    return NextResponse.json({
      user_id: user.user_id,
      realized_pnl: Number(summary.realized_pnl),
      unrealized_pnl: Number(summary.unrealized_pnl),
      total_pnl: Number(summary.total_pnl),
      total_equity: Number(summary.total_equity),
      holdings,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
