import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { HttpError, mapMysqlErrorToHttp } from "@/db/pool";

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof ZodError) {
    const first = err.errors[0];
    return NextResponse.json(
      { detail: first ? `${first.path.join(".")}: ${first.message}` : "Validation error" },
      { status: 400 }
    );
  }
  const httpErr = err instanceof HttpError ? err : mapMysqlErrorToHttp(err);
  return NextResponse.json(
    { detail: httpErr.message },
    { status: httpErr.status }
  );
}

export function parseIntParam(raw: string, name = "id"): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new HttpError(400, `Invalid ${name}`);
  }
  return n;
}

export function parseQueryInt(
  raw: string | null,
  fallback: number,
  min: number,
  max: number
): number {
  if (raw === null || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}
