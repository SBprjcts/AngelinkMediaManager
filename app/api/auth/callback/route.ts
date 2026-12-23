import { NextRequest, NextResponse } from "next/server";
import { siteOrigin } from "@/lib/origin";
import { decodeJwt } from "jose";
import { config } from "@/lib/config";
import { writeSession } from "@/lib/session";

export async function GET(req: NextRequest) {
  const fail = (reason: string) => NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(reason)}`, siteOrigin(req)));
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (!code || !state || state !== req.cookies.get("amm_state")?.value) return fail("signin");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.googleClientId(),
      client_secret: config.googleClientSecret(),
      redirect_uri: new URL("/api/auth/callback", siteOrigin(req)).toString(),
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) return fail("signin");
  const t = await res.json();
  // The ID token comes straight from Google's token endpoint over TLS, so its claims can be read directly.
  const claims = decodeJwt(t.id_token) as { email?: string; email_verified?: boolean; name?: string; picture?: string };
  const email = (claims.email || "").toLowerCase();
  if (!email || claims.email_verified === false || !config.allowedEmails().includes(email)) return fail("not-allowed");
  if (!t.refresh_token) return fail("signin");

  await writeSession({
    email,
    name: claims.name || email,
    picture: claims.picture,
    refreshToken: t.refresh_token,
    accessToken: t.access_token,
    expiresAt: Date.now() + t.expires_in * 1000,
  });
  const out = NextResponse.redirect(new URL("/library", siteOrigin(req)));
  out.cookies.delete("amm_state");
  return out;
}
