import { NextRequest, NextResponse } from "next/server";
import { listSectors } from "@/db/repos/analytics-admin";
import { handleApiError } from "@/lib/api-helpers";
import { requireAdmin } from "@/lib/auth/session";

export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req);
    return NextResponse.json({ items: await listSectors() });
  } catch (err) {
    return handleApiError(err);
  }
}
