import { NextResponse } from "next/server";
import { checkDbHealth } from "@/db/pool";

export async function GET() {
  const status = await checkDbHealth();
  return NextResponse.json(status);
}
