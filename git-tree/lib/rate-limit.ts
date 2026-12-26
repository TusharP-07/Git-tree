import { Ratelimit } from "@upstash/ratelimit";
import { redis } from "./redis";

// Only create ratelimiter if redis is configured
export const ratelimit = redis
  ? new Ratelimit({
      redis: redis,
      limiter: Ratelimit.slidingWindow(20, "1 m"), // 20 requests per minute
    analytics: false,
    timeout: 600,
      ephemeralCache: new Map(), // Optional: local cache to prevent a redis call for every single request
    })
  : null;

// Fallback in-memory rate limiter for when Redis is not available
interface RateLimitEntry {
  count: number;
  resetAt: number;
}
const entries = new Map<string, RateLimitEntry>();
const MAX_IDENTITIES = 4096;
const WINDOW_MS = 60_000;
let redisRetryAt = 0;
let paidBudget: RateLimitEntry = { count: 0, resetAt: 0 };

function fallbackRateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = entries.get(key);

  if (!entry || entry.resetAt <= now) {
    if (entries.size >= MAX_IDENTITIES) {
      for (const [id, value] of entries) if (value.resetAt <= now) entries.delete(id);
      // Do not evict active limits to admit new identities during abuse.
      if (entries.size >= MAX_IDENTITIES) return true;
    }
    entries.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }

  entry.count += 1;
  return entry.count > limit;
}

function localLimit(identifier: string, paid: boolean) {
  const now = Date.now();
  if (paid && paidBudget.resetAt <= now) paidBudget = { count: 0, resetAt: now + WINDOW_MS };
  const limited = fallbackRateLimit(`${paid ? "ai" : "repo"}:${identifier}`, paid ? 10 : 20, WINDOW_MS);
  const success = !limited && (!paid || paidBudget.count < 60);
  if (success && paid) paidBudget.count++;
  return { success, headers: new Headers(success ? {} : { "Retry-After": "60" }) };
}

// Redis failure falls back to bounded, per-instance limits, never unlimited access.
// This is a degraded mode, not a global distributed cost cap.
export async function checkRateLimit(identifier: string, { paid = false } = {}) {
  if (!ratelimit || Date.now() < redisRetryAt) return localLimit(identifier, paid);

  try {
    const { success, limit, reset, remaining, reason } = await ratelimit.limit(identifier);
    if (reason === "timeout") throw new Error("Rate limit deadline");
    
    const headers = new Headers();
    headers.set("X-RateLimit-Limit", limit.toString());
    headers.set("X-RateLimit-Remaining", remaining.toString());
    headers.set("X-RateLimit-Reset", reset.toString());

    return { success, headers };
  } catch {
    redisRetryAt = Date.now() + 15_000;
    console.warn("Distributed rate limiter unavailable; using bounded local limits.");
    return localLimit(identifier, paid);
  }
}
