import "server-only";
import { cookies } from "next/headers";
import { EncryptJWT, jwtDecrypt } from "jose";
import { createHash } from "crypto";
import { config } from "./config";

// The session lives in one encrypted cookie: no database needed.
export type Session = {
  email: string;
  name: string;
  picture?: string;
  refreshToken: string;
  accessToken: string;
  expiresAt: number; // ms since epoch
};

const COOKIE = "amm_session";
const MAX_AGE = 60 * 60 * 24 * 180; // 180 days

function key() {
  return createHash("sha256").update(config.sessionSecret()).digest();
}

export async function sealSession(s: Session): Promise<string> {
  return new EncryptJWT({ ...s })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .encrypt(key());
}

export async function readSession(): Promise<Session | null> {
  const raw = (await cookies()).get(COOKIE)?.value;
  if (!raw) return null;
  try {
    const { payload } = await jwtDecrypt(raw, key());
    const s = payload as unknown as Session;
    if (!config.allowedEmails().includes(s.email.toLowerCase())) return null;
    return s;
  } catch {
    return null;
  }
}

export async function writeSession(s: Session) {
  (await cookies()).set(COOKIE, await sealSession(s), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE,
  });
}

export async function clearSession() {
  (await cookies()).delete(COOKIE);
}

export class AuthError extends Error {}

// Returns a valid Google access token, refreshing it when it is about to expire.
export async function getAccessToken(): Promise<string> {
  const s = await readSession();
  if (!s) throw new AuthError("Not signed in");
  if (s.expiresAt - Date.now() > 60_000) return s.accessToken;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.googleClientId(),
      client_secret: config.googleClientSecret(),
      refresh_token: s.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) throw new AuthError("Google sign-in expired");
  const t = await res.json();
  const next = { ...s, accessToken: t.access_token, expiresAt: Date.now() + t.expires_in * 1000 };
  try {
    await writeSession(next);
  } catch {
    // Cookies can't be written while a Server Component renders; the token is still valid for this request.
  }
  return next.accessToken;
}
