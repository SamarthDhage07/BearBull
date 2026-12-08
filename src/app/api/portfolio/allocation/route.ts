import { NextRequest, NextResponse } from "next/server";
import { getPortfolioAllocation } from "@/db/repos/trading";
import { handleApiError } from "@/lib/api-helpers";
import { getCurrentUser } from "@/lib/auth/session";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    return NextResponse.json(await getPortfolioAllocation(user.user_id));
  } catch (err) {
    return handleApiError(err);
  }
}
