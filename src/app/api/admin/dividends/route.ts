import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { declareDividend, listDividends } from "@/db/repos/analytics-admin";
import { handleApiError } from "@/lib/api-helpers";
import { requireAdmin } from "@/lib/auth/session";

const declareSchema = z.object({
  stock_id: z.number().int().min(1),
  amount_per_share: z.number().positive(),
});

export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req);
    return NextResponse.json({ items: await listDividends() });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin(req);
    const payload = declareSchema.parse(await req.json());
    const div = await declareDividend(
      payload.stock_id,
      payload.amount_per_share
    );
    return NextResponse.json(div, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
