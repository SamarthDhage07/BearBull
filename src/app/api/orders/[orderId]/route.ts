import { NextRequest, NextResponse } from "next/server";
import { HttpError } from "@/db/pool";
import { cancelOrder, getOrderById } from "@/db/repos/trading";
import { handleApiError, parseIntParam } from "@/lib/api-helpers";
import { getCurrentUser } from "@/lib/auth/session";
import { cancelHumanOrderInActiveEngine } from "@/lib/engine/runtime-store";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ orderId: string }> }
) {
  try {
    const user = await getCurrentUser(req);
    const { orderId } = await context.params;
    const oid = parseIntParam(orderId, "orderId");
    const order = await getOrderById(oid);
    if (!order) {
      throw new HttpError(404, "Order not found");
    }
    if (Number(order.user_id) !== user.user_id && user.role !== "ADMIN") {
      throw new HttpError(403, "Not authorized to view this order");
    }
    return NextResponse.json(order);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ orderId: string }> }
) {
  try {
    const user = await getCurrentUser(req);
    const { orderId } = await context.params;
    const oid = parseIntParam(orderId, "orderId");
    const cancelled = await cancelOrder(
      user.user_id,
      oid,
      cancelHumanOrderInActiveEngine
    );
    return NextResponse.json(cancelled);
  } catch (err) {
    return handleApiError(err);
  }
}
