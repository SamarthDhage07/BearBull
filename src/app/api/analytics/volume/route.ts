import { NextResponse } from "next/server";
import { getVolumeBreakdown } from "@/db/repos/analytics-admin";
import { handleApiError } from "@/lib/api-helpers";

export async function GET() {
  try {
    return NextResponse.json(await getVolumeBreakdown());
  } catch (err) {
    return handleApiError(err);
  }
}
