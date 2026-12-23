import type { NextRequest } from "next/server";

// The public address of the site, used for the Google sign-in redirect.
// APP_URL wins when set; otherwise the forwarded host from Vercel is used.
export function siteOrigin(req: NextRequest): string {
  const env = process.env.APP_URL?.replace(/\/+$/, "");
  if (env) return env;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || req.nextUrl.host;
  const proto = req.headers.get("x-forwarded-proto") || (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
