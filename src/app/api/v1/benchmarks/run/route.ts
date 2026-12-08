import { NextRequest, NextResponse } from "next/server";
import { handleApiError, parseQueryInt } from "@/lib/api-helpers";
import { DataStructureBenchmark } from "@/lib/engine/benchmark";

export async function POST(req: NextRequest) {
  try {
    const orders = parseQueryInt(
      req.nextUrl.searchParams.get("orders"),
      5000,
      500,
      25000
    );
    const seed = parseQueryInt(
      req.nextUrl.searchParams.get("seed"),
      42,
      1,
      999999
    );
    return NextResponse.json(DataStructureBenchmark.runBenchmark(orders, seed));
  } catch (err) {
    return handleApiError(err);
  }
}
