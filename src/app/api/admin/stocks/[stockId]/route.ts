import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { softDeactivateStock, updateStock } from "@/db/repos/analytics-admin";
import { handleApiError, parseIntParam } from "@/lib/api-helpers";
import { requireAdmin } from "@/lib/auth/session";

const updateStockSchema = z.object({
  tick_size: z.number().positive().optional(),
  lot_size: z.number().int().min(1).optional(),
  price_source: z.enum(["ENGINE", "FEED", "engine", "feed"]).optional(),
  is_active: z.boolean().optional(),
});

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ stockId: string }> }
) {
  try {
    await requireAdmin(req);
    const { stockId } = await context.params;
    const sid = parseIntParam(stockId, "stockId");
    const payload = updateStockSchema.parse(await req.json());
    return NextResponse.json(
      await updateStock({
        stockId: sid,
        tickSize: payload.tick_size,
        lotSize: payload.lot_size,
        priceSource: payload.price_source
          ? (payload.price_source.toUpperCase() as "ENGINE" | "FEED")
          : undefined,
        isActive: payload.is_active,
      })
    );
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ stockId: string }> }
) {
  try {
    await requireAdmin(req);
    const { stockId } = await context.params;
    const sid = parseIntParam(stockId, "stockId");
    return NextResponse.json(await softDeactivateStock(sid));
  } catch (err) {
    return handleApiError(err);
  }
}
