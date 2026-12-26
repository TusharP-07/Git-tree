import { Redis } from '@upstash/redis'

// Check if environment variables are set to avoid crashing during build/development if not configured
const url = process.env.UPSTASH_REDIS_REST_URL || ''
const token = process.env.UPSTASH_REDIS_REST_TOKEN || ''

export const redis = (url && token) ? new Redis({
  url,
  token,
  // Bound background work and avoid replaying a possibly committed increment.
  retry: { retries: 0 },
  signal: () => AbortSignal.timeout(6_000),
}) : null;
