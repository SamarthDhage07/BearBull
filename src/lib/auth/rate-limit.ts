import { HttpError } from "@/db/pool";

class LoginRateLimiter {
  private attempts = new Map<string, number[]>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;

  constructor(maxAttempts = 10, windowSeconds = 60) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowSeconds * 1000;
  }

  private prune(key: string, now: number): number[] {
    const arr = this.attempts.get(key) ?? [];
    const valid = arr.filter((ts) => now - ts <= this.windowMs);
    this.attempts.set(key, valid);
    return valid;
  }

  checkAllowed(key: string): void {
    const now = Date.now();
    const valid = this.prune(key, now);
    if (valid.length >= this.maxAttempts) {
      throw new HttpError(
        429,
        "Too many login attempts. Please retry in a minute."
      );
    }
  }

  recordFailure(key: string): void {
    const now = Date.now();
    const valid = this.prune(key, now);
    valid.push(now);
    this.attempts.set(key, valid);
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }
}

const globalForRate = globalThis as typeof globalThis & {
  __bearbullLoginLimiter?: LoginRateLimiter;
};

export const loginRateLimiter =
  globalForRate.__bearbullLoginLimiter ??
  (globalForRate.__bearbullLoginLimiter = new LoginRateLimiter());

export function getClientRateKey(req: Request, username: string): string {
  const forwarded = req.headers.get("x-forwarded-for");
  const ip = forwarded ? forwarded.split(",")[0].trim() : "local";
  return `${ip}:${username.trim().toLowerCase()}`;
}
