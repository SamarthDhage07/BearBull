import { NextResponse } from "next/server";
import { stepFeedPrices } from "@/db/repos/trading";
import { handleApiError } from "@/lib/api-helpers";

export async function POST() {
  try {
    const res = await stepFeedPrices();
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
