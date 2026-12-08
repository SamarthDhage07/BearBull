import { NextRequest, NextResponse } from "next/server";
import { getWalletSummary } from "@/db/repos/auth-wallet";
import { handleApiError } from "@/lib/api-helpers";
import { getCurrentUser } from "@/lib/auth/session";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    const wallet = await getWalletSummary(user.user_id);
    return NextResponse.json(wallet);
  } catch (err) {
    return handleApiError(err);
  }
}
