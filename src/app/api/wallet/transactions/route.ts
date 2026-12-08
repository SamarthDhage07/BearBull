import { NextRequest, NextResponse } from "next/server";
import { listWalletTransactions } from "@/db/repos/auth-wallet";
import { handleApiError, parseQueryInt } from "@/lib/api-helpers";
import { getCurrentUser } from "@/lib/auth/session";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    const sp = req.nextUrl.searchParams;
    const limit = parseQueryInt(sp.get("limit"), 50, 1, 200);
    const offset = parseQueryInt(sp.get("offset"), 0, 0, 100000);
    const res = await listWalletTransactions(user.user_id, limit, offset);
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
