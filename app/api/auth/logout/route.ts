import { NextRequest, NextResponse } from "next/server";
import { siteOrigin } from "@/lib/origin";
import { clearSession } from "@/lib/session";

export async function POST(req: NextRequest) {
  await clearSession();
  return NextResponse.redirect(new URL("/login", siteOrigin(req)), { status: 303 });
}
