import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createStock } from "@/db/repos/analytics-admin";
import { handleApiError } from "@/lib/api-helpers";
import { requireAdmin } from "@/lib/auth/session";

const createStockSchema = z.object({
  company_id: z.number().int().min(1),
  ticker: z.string().trim().min(1).max(24),
  initial_price: z.number().positive(),
  tick_size: z.number().positive().default(0.05),
  lot_size: z.number().int().min(1).default(1),
  total_shares: z.number().int().min(1).default(1000000),
  price_source: z.enum(["ENGINE", "FEED", "engine", "feed"]).default("FEED"),
});

export async function POST(req: NextRequest) {
  try {
    await requireAdmin(req);
    const payload = createStockSchema.parse(await req.json());
    const stock = await createStock({
      companyId: payload.company_id,
      ticker: payload.ticker,
      initialPrice: payload.initial_price,
      tickSize: payload.tick_size,
      lotSize: payload.lot_size,
      totalShares: payload.total_shares,
      priceSource: payload.price_source.toUpperCase() as "ENGINE" | "FEED",
    });
    return NextResponse.json(stock, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
