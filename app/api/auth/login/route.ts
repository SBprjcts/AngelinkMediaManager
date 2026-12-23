import { NextRequest, NextResponse } from "next/server";
import { siteOrigin } from "@/lib/origin";
import { randomBytes } from "crypto";
import { config, GOOGLE_SCOPES } from "@/lib/config";

export async function GET(req: NextRequest) {
  const state = randomBytes(16).toString("hex");
  const redirectUri = new URL("/api/auth/callback", siteOrigin(req)).toString();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: config.googleClientId(),
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  }).toString();
  const res = NextResponse.redirect(url);
  res.cookies.set("amm_state", state, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600, secure: req.nextUrl.protocol === "https:" });
  return res;
}
