import { NextResponse } from "next/server";
import { getActiveRunsMap } from "@/lib/engine/runtime-store";

export async function GET() {
  return NextResponse.json({
    status: "online",
    system: "BearBull Electronic Trading Platform & Research Lab",
    version: "2.0.0-NEXT",
    active_simulations: Array.from(getActiveRunsMap().keys()),
  });
}
