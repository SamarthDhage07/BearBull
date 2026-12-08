import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { walletDeposit } from "@/db/repos/auth-wallet";
import { handleApiError } from "@/lib/api-helpers";
import { getCurrentUser } from "@/lib/auth/session";

const amountSchema = z.object({
  amount: z.number().positive().max(100_000_000),
  description: z.string().max(255).nullable().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    const payload = amountSchema.parse(await req.json());
    const wallet = await walletDeposit(
      user.user_id,
      payload.amount,
      payload.description || "Cash deposit"
    );
    return NextResponse.json(wallet);
  } catch (err) {
    return handleApiError(err);
  }
}
