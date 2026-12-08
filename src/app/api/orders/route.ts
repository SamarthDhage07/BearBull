import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listUserOrders, placeOrder } from "@/db/repos/trading";
import { handleApiError, parseQueryInt } from "@/lib/api-helpers";
import { getCurrentUser } from "@/lib/auth/session";
import { submitHumanOrderToActiveEngine } from "@/lib/engine/runtime-store";

const placeOrderSchema = z.object({
  stock_id: z.number().int().min(1),
  side: z.enum(["BUY", "SELL", "buy", "sell"]),
  order_type: z.enum(["MARKET", "LIMIT", "market", "limit"]),
  time_in_force: z
    .enum(["DAY", "GTC", "IOC", "day", "gtc", "ioc"])
    .default("DAY"),
  quantity: z.number().positive().max(1_000_000),
  limit_price: z.number().positive().nullable().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    const payload = placeOrderSchema.parse(await req.json());

    const order = await placeOrder({
      userId: user.user_id,
      stockId: payload.stock_id,
      side: payload.side.toUpperCase() as "BUY" | "SELL",
      orderType: payload.order_type.toUpperCase() as "MARKET" | "LIMIT",
      timeInForce: payload.time_in_force.toUpperCase() as "DAY" | "GTC" | "IOC",
      quantity: payload.quantity,
      limitPrice: payload.limit_price ?? null,
      engineHook: submitHumanOrderToActiveEngine,
    });

    return NextResponse.json(order, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    const sp = req.nextUrl.searchParams;
    const status = sp.get("status");
    const stockIdRaw = sp.get("stock_id");
    const stockId = stockIdRaw ? Number(stockIdRaw) : null;
    const limit = parseQueryInt(sp.get("limit"), 50, 1, 200);
    const offset = parseQueryInt(sp.get("offset"), 0, 0, 100000);

    const res = await listUserOrders({
      userId: user.user_id,
      status,
      stockId: Number.isFinite(stockId) && stockId! > 0 ? stockId : null,
      limit,
      offset,
    });
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
