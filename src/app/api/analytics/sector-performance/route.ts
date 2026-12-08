import { NextResponse } from "next/server";
import { getSectorPerformance } from "@/db/repos/market";
import { handleApiError } from "@/lib/api-helpers";

export async function GET() {
  try {
    return NextResponse.json({ items: await getSectorPerformance() });
  } catch (err) {
    return handleApiError(err);
  }
}
