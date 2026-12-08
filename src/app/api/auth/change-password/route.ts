import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { HttpError } from "@/db/pool";
import { getUserByLogin, updatePasswordHash } from "@/db/repos/auth-wallet";
import { handleApiError } from "@/lib/api-helpers";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { getCurrentUser } from "@/lib/auth/session";

const changePwSchema = z.object({
  current_password: z.string().min(1).max(128),
  new_password: z.string().min(6).max(128),
});

export async function POST(req: NextRequest) {
  try {
    const currentUser = await getCurrentUser(req);
    const body = await req.json();
    const payload = changePwSchema.parse(body);

    const fullUser = await getUserByLogin(currentUser.username);
    if (
      !fullUser ||
      !(await verifyPassword(payload.current_password, fullUser.password_hash))
    ) {
      throw new HttpError(400, "Current password is incorrect");
    }

    const newHash = await hashPassword(payload.new_password);
    await updatePasswordHash(currentUser.user_id, newHash);
    return NextResponse.json({
      status: "ok",
      message: "Password updated successfully",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
