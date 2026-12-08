import { NextRequest, NextResponse } from "next/server";
import { payDividend } from "@/db/repos/analytics-admin";
import { handleApiError, parseIntParam } from "@/lib/api-helpers";
import { requireAdmin } from "@/lib/auth/session";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ dividendId: string }> }
) {
  try {
    await requireAdmin(req);
    const { dividendId } = await context.params;
    const did = parseIntParam(dividendId, "dividendId");
    return NextResponse.json(await payDividend(did));
  } catch (err) {
    return handleApiError(err);
  }
}
