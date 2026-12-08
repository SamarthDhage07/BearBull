import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError } from "@/db/pool";
import {
  getUserByLogin,
  getWalletSummary,
  touchLastLogin,
} from "@/db/repos/auth-wallet";
import { handleApiError } from "@/lib/api-helpers";
import { verifyPassword } from "@/lib/auth/password";
import { getClientRateKey, loginRateLimiter } from "@/lib/auth/rate-limit";
import { buildSessionCookieHeader, createAccessToken } from "@/lib/auth/session";

const loginSchema = z.object({
  username: z.string().trim().min(2).max(255),
  password: z.string().min(1).max(128),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const payload = loginSchema.parse(body);

    const rateKey = getClientRateKey(req, payload.username);
    loginRateLimiter.checkAllowed(rateKey);

    const user = await getUserByLogin(payload.username);
    const ok =
      user &&
      user.is_active &&
      (await verifyPassword(payload.password, user.password_hash));

    if (!ok || !user) {
      loginRateLimiter.recordFailure(rateKey);
      throw new HttpError(401, "Invalid username or password");
    }

    loginRateLimiter.reset(rateKey);
    await touchLastLogin(user.user_id);
    const wallet = await getWalletSummary(user.user_id);
    const token = await createAccessToken(user.user_id, user.username, user.role);

    const res = NextResponse.json({
      access_token: token,
      token_type: "bearer",
      user: {
        user_id: user.user_id,
        username: user.username,
        email: user.email,
        role: user.role,
        is_active: user.is_active,
        created_at: user.created_at,
        last_login_at: user.last_login_at,
      },
      wallet_balance: wallet.balance,
    });

    const cookie = buildSessionCookieHeader(token);
    res.cookies.set(cookie.name, cookie.value, cookie.options);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
