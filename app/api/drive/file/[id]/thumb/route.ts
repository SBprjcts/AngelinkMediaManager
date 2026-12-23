import { NextRequest, NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { assertInsideRoot, getFile } from "@/lib/drive";
import { getAccessToken } from "@/lib/session";

// Returns a thumbnail image (size in pixels via ?s=, default 480).
export const GET = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  await assertInsideRoot(id);
  const f = await getFile(id);
  if (!f.thumbnailLink) return NextResponse.json({ error: "No thumbnail" }, { status: 404 });
  const size = Math.min(1600, Math.max(64, Number(req.nextUrl.searchParams.get("s")) || 480));
  const url = f.thumbnailLink.replace(/=s\d+$/, `=s${size}`);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${await getAccessToken()}` } });
  if (!res.ok) return NextResponse.json({ error: "No thumbnail" }, { status: 404 });
  return new Response(res.body, {
    headers: { "content-type": res.headers.get("content-type") || "image/jpeg", "cache-control": "private, max-age=86400" },
  });
});
