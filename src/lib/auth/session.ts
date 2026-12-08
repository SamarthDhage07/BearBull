import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import type { RowDataPacket } from "mysql2/promise";
import { getDbConfig } from "@/db/config";
import { HttpError, withConnection } from "@/db/pool";

export const SESSION_COOKIE_NAME = "bearbull_session";

export interface SessionUser {
  user_id: number;
  username: string;
  email: string;
  role: "TRADER" | "ADMIN" | "AGENT";
  is_active: boolean;
  created_at: Date | string;
  last_login_at: Date | string | null;
}

export interface TokenPayload {
  sub: string;
  username: string;
  role: string;
  iat?: number;
  exp?: number;
}

function getSecretKey(): Uint8Array {
  const { jwtSecret } = getDbConfig();
  return new TextEncoder().encode(jwtSecret);
}

export async function createAccessToken(
  userId: number,
  username: string,
  role: string
): Promise<string> {
  const { jwtExpireMinutes } = getDbConfig();
  return new SignJWT({ username, role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(userId))
    .setIssuedAt()
    .setExpirationTime(`${jwtExpireMinutes}m`)
    .sign(getSecretKey());
}

export async function verifyAccessToken(token: string): Promise<TokenPayload> {
  try {
    const { payload } = await jwtVerify(token, getSecretKey(), {
      algorithms: ["HS256"],
    });
    if (!payload.sub) {
      throw new HttpError(401, "Invalid authentication token");
    }
    return {
      sub: String(payload.sub),
      username: String(payload.username ?? ""),
      role: String(payload.role ?? "TRADER"),
      iat: payload.iat,
      exp: payload.exp,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.toLowerCase().includes("exp")) {
      throw new HttpError(401, "Token has expired");
    }
    throw new HttpError(401, "Invalid authentication token");
  }
}

export function extractTokenFromRequest(req?: NextRequest | Request): string | null {
  if (req) {
    const auth = req.headers.get("authorization");
    if (auth && auth.toLowerCase().startsWith("bearer ")) {
      const bearer = auth.slice(7).trim();
      if (bearer) return bearer;
    }
    if ("cookies" in req && typeof req.cookies?.get === "function") {
      const c = req.cookies.get(SESSION_COOKIE_NAME)?.value;
      if (c) return c;
    }
    const cookieHeader = req.headers.get("cookie");
    if (cookieHeader) {
      const match = cookieHeader
        .split(";")
        .map((s) => s.trim())
        .find((s) => s.startsWith(`${SESSION_COOKIE_NAME}=`));
      if (match) {
        return decodeURIComponent(match.slice(SESSION_COOKIE_NAME.length + 1));
      }
    }
  }
  return null;
}

export async function getCurrentUser(
  req?: NextRequest | Request
): Promise<SessionUser> {
  let token = extractTokenFromRequest(req);
  if (!token) {
    try {
      const jar = await cookies();
      token = jar.get(SESSION_COOKIE_NAME)?.value ?? null;
    } catch {
      token = null;
    }
  }

  if (!token) {
    throw new HttpError(401, "Authentication required");
  }

  const payload = await verifyAccessToken(token);
  const userId = Number(payload.sub);
  if (!Number.isFinite(userId) || userId <= 0) {
    throw new HttpError(401, "Invalid user token");
  }

  const row = await withConnection(async (conn) => {
    const [rows] = await conn.execute<RowDataPacket[]>(
      "SELECT user_id, username, email, role, is_active, created_at, last_login_at FROM users WHERE user_id = ? LIMIT 1",
      [userId]
    );
    return rows[0];
  });

  if (!row || !row.is_active) {
    throw new HttpError(401, "User account inactive or missing");
  }

  return {
    user_id: Number(row.user_id),
    username: String(row.username),
    email: String(row.email),
    role: row.role as "TRADER" | "ADMIN" | "AGENT",
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
    last_login_at: row.last_login_at ?? null,
  };
}

export async function requireAdmin(
  req?: NextRequest | Request
): Promise<SessionUser> {
  const user = await getCurrentUser(req);
  if (user.role !== "ADMIN") {
    throw new HttpError(403, "ADMIN privileges required");
  }
  return user;
}

export function buildSessionCookieHeader(token: string): {
  name: string;
  value: string;
  options: {
    httpOnly: boolean;
    sameSite: "lax";
    secure: boolean;
    path: string;
    maxAge: number;
  };
} {
  const { jwtExpireMinutes } = getDbConfig();
  return {
    name: SESSION_COOKIE_NAME,
    value: token,
    options: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: jwtExpireMinutes * 60,
    },
  };
}
