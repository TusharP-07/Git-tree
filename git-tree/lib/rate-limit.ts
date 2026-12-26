import { Ratelimit } from "@upstash/ratelimit";
import { redis } from "./redis";

// Only create ratelimiter if redis is configured
export const ratelimit = redis
  ? new Ratelimit({
      redis: redis,
      limiter: Ratelimit.slidingWindow(20, "1 m"), // 20 requests per minute
      analytics: false,
      // The caller owns the deadline so a late result can restore service.
      timeout: 0,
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

// Let an idle connection warm up without holding every repository request open.
// A late response updates health only. Never replay a rate-limit increment.
let lastHealthyAt = 0;
let latestAttempt = 0;
const COOLDOWN_MS = 15_000;

function failureKind(error: unknown) {
  if (!(error instanceof Error)) return "unavailable";
  if (/NOPERM|WRONGPASS|NOAUTH|unauthorized|forbidden/i.test(error.message)) return "credentials-or-permissions";
  if (/timeout|deadline/i.test(error.name + error.message)) return "timeout";
  return "connection-or-service";
}

export async function checkRateLimit(identifier: string, { paid = false } = {}) {
  const started = Date.now();
  if (!ratelimit || started < redisRetryAt) return localLimit(identifier, paid);

  const cold = !lastHealthyAt || started - lastHealthyAt > 30_000;
  const budget = paid ? 5_000 : cold ? 1_200 : 600;
  const attempt = ++latestAttempt;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const pending = ratelimit.limit(identifier).then(result => {
      if (result.reason === "timeout") throw new Error("Rate limit deadline");
      if (attempt === latestAttempt) {
        lastHealthyAt = Date.now();
        redisRetryAt = 0;
      }
      return result;
    });
    const { success, limit, reset, remaining } = await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Rate limit deadline")), budget);
      }),
    ]);
    const headers = new Headers();
    headers.set("X-RateLimit-Limit", limit.toString());
    headers.set("X-RateLimit-Remaining", remaining.toString());
    headers.set("X-RateLimit-Reset", reset.toString());
    return { success, headers };
  } catch (error) {
    if (attempt === latestAttempt) {
      redisRetryAt = Date.now() + COOLDOWN_MS;
      lastHealthyAt = 0;
      console.warn("Distributed rate limiter unavailable; using bounded local limits.", {
        cause: failureKind(error), elapsedMs: Date.now() - started, budgetMs: budget,
      });
    }
    return localLimit(identifier, paid);
  } finally {
    clearTimeout(timer);
  }
}
