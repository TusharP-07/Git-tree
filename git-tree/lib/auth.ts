import "server-only";
import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import { encode, decode, getToken } from "next-auth/jwt";
import { headers } from "next/headers";
import { redis } from "./redis";

const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
const lifetime = 7 * 86400;
const vaultKey = (handle: string) => "oauth:v1:" + handle;

export const { handlers, signIn, signOut } = NextAuth({
  secret,
  trustHost: true,
  session: { strategy: "jwt", maxAge: lifetime },
  providers: [GitHub({
    clientId: process.env.GITHUB_CLIENT_ID!,
    clientSecret: process.env.GITHUB_CLIENT_SECRET!,
    authorization: { params: { scope: "read:user" } },
  })],
  callbacks: {
    async jwt({ token, account }) {
      if (account) {
        if (!redis || !secret || account.provider !== "github" || !/^\d+$/.test(account.providerAccountId) || !account.access_token) return null;
        // Without an adapter, Auth.js assigns a fresh random subject on sign-in.
        token.sub = "github:" + account.providerAccountId;
        const handle = crypto.randomUUID();
        const salt = vaultKey(handle);
        const sealed = await encode({ secret, salt, maxAge: lifetime, token: {
          sub: token.sub, credential: account.access_token,
        } });
        await redis.setex(salt, lifetime, sealed);
        token.handle = handle;
        token.until = Date.now() + lifetime * 1000;
      }
      if (!token.sub || typeof token.handle !== "string" || typeof token.until !== "number" || token.until <= Date.now()) return null;
      return { sub: token.sub, name: token.name, handle: token.handle, until: token.until };
    },
    session({ session, token }) {
      return { expires: session.expires, user: { id: token.sub!, name: token.name } };
    },
  },
  events: {
    async signOut(event) {
      if ("token" in event && typeof event.token?.handle === "string") {
        await redis?.del(vaultKey(event.token.handle)).catch(() => console.warn("Session cleanup failed"));
      }
    },
  },
});

// Route-only identity. Ignore Authorization and all client-provided user fields.
export async function auth() {
  const cookie = (await headers()).get("cookie") ?? "";
  if (!cookie || !secret) return null;
  const secureCookie = /(?:^|;\s*)__Secure-authjs\.session-token(?:\.\d+)?=/.test(cookie);
  const token = await getToken({ req: { headers: { cookie } }, secret, secureCookie });
  if (!token?.sub || typeof token.handle !== "string" || typeof token.until !== "number" || token.until <= Date.now()) return null;
  const salt = vaultKey(token.handle);
  const sealed = await redis?.get<string>(salt).catch(() => { throw new Error("Session service unavailable"); });
  if (!sealed) throw new Error("Session expired. Sign in again.");
  const value = await decode({ token: sealed, secret, salt });
  if (value?.sub !== token.sub || typeof value.credential !== "string") throw new Error("Invalid session");
  return { user: { id: token.sub }, accessToken: value.credential };
}
