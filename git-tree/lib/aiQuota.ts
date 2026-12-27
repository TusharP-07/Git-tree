import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { redis } from "./redis";

// All scopes live in one cluster slot. Reserve before provider work, with no
// refund on disconnect or error. A crashed worker cannot strand a lease.
export const reserveScript = `
local now=tonumber(redis.call('TIME')[1])
local day=math.floor(now/86400)
local minute=math.floor(now/60)
local cost=tonumber(ARGV[2])
for i,key in ipairs(KEYS) do
  local j=3+(i-1)*3
  redis.call('ZREMRANGEBYSCORE',key, '-inf', now)
  if redis.call('ZCARD',key)>=tonumber(ARGV[j]) then return 10 end
  if tonumber(redis.call('GET',key..':m:'..minute) or '0')>=tonumber(ARGV[j+1]) then return 60-now%60 end
  if tonumber(redis.call('GET',key..':d:'..day) or '0')+cost>tonumber(ARGV[j+2]) then return 86400-now%86400 end
end
for _,key in ipairs(KEYS) do
  local m=key..':m:'..minute
  local d=key..':d:'..day
  redis.call('INCR',m)
  redis.call('EXPIRE',m,120)
  redis.call('INCRBY',d,cost)
  redis.call('EXPIRE',d,172800)
  redis.call('ZADD',key,now+90,ARGV[1])
  redis.call('EXPIRE',key,120)
end
return 0`;

export function trustedAddress(req: Request) {
  const ip = process.env.VERCEL === "1" ? req.headers.get("x-vercel-forwarded-for")?.trim() : undefined;
  return ip && isIP(ip) ? ip : "shared";
}

export async function reserveAI(req: Request, user: string, kind: "chat" | "summary") {
  const client = redis;
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  const unavailable = () => Response.json({ error: "AI quota service unavailable. Try again later." }, {status:503});
  if (!client || !secret || !user) return unavailable();
  const hash = (v: string) => createHmac("sha256",secret).update(v).digest("hex");
  const keys = ["global","user:"+hash(user),"ip:"+hash(trustedAddress(req))].map(k=>"{ai-v1}:"+k);
  const id = randomUUID();
  const daily = Number(process.env.AI_DAILY_TOKEN_BUDGET ?? 24_000_000);
  if (!Number.isSafeInteger(daily) || daily <= 0) return unavailable();
  try {
    const wait = await client.eval<(string | number)[], number>(reserveScript, keys, [id, kind === "chat" ? 300000 : 80000,
      12, 60, daily, 2, 6, 3000000, 4, 15, 6000000]);
    if (!Number.isSafeInteger(wait) || wait < 0) return unavailable();
    if (wait) return Response.json({error: "AI quota reached. Retry in " + wait + " seconds."}, {status:429,headers:{"Retry-After":String(wait)}});
    let released = false;
    return async () => {
      if (released) return;
      released = true;
      try { await client.eval("for _,k in ipairs(KEYS) do redis.call('ZREM',k,ARGV[1]) end return 1",keys,[id]); }
      catch { console.warn("AI lease will expire automatically"); }
    };
  } catch { return unavailable(); }
}
