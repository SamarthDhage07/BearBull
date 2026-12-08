import { NextResponse } from "next/server";
import { z } from "zod";
import { registerUser } from "@/db/repos/auth-wallet";
import { handleApiError } from "@/lib/api-helpers";
import { hashPassword } from "@/lib/auth/password";
import { buildSessionCookieHeader, createAccessToken } from "@/lib/auth/session";

const registerSchema = z.object({
  username: z.string().trim().min(2).max(64),
  email: z.string().trim().email().max(255),
  password: z.string().min(6).max(128),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const payload = registerSchema.parse(body);

    const pwHash = await hashPassword(payload.password);
    const created = await registerUser(
      payload.username,
      payload.email,
      pwHash,
      "TRADER"
    );
    const token = await createAccessToken(
      created.user_id,
      created.username,
      created.role
    );

    const res = NextResponse.json(
      {
        access_token: token,
        token_type: "bearer",
        user: {
          user_id: created.user_id,
          username: created.username,
          email: created.email,
          role: created.role,
          is_active: created.is_active,
          created_at: created.created_at,
          last_login_at: null,
        },
        wallet_balance: created.balance,
      },
      { status: 201 }
    );

    const cookie = buildSessionCookieHeader(token);
    res.cookies.set(cookie.name, cookie.value, cookie.options);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
