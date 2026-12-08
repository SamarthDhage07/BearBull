import { NextRequest, NextResponse } from "next/server";
import { runEndOfDay } from "@/db/repos/analytics-admin";
import { handleApiError } from "@/lib/api-helpers";
import { requireAdmin } from "@/lib/auth/session";

export async function POST(req: NextRequest) {
  try {
    await requireAdmin(req);
    return NextResponse.json(await runEndOfDay());
  } catch (err) {
    return handleApiError(err);
  }
}
