import { NextResponse } from "next/server";
import { getSectorPerformance } from "@/db/repos/market";
import { handleApiError } from "@/lib/api-helpers";

export async function GET() {
  try {
    const items = await getSectorPerformance();
    return NextResponse.json({ items });
  } catch (err) {
    return handleApiError(err);
  }
}
