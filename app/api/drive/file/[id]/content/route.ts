import { NextRequest } from "next/server";
import { handler } from "@/lib/api";
import { assertInsideRoot, driveFetch } from "@/lib/drive";

// Streams a file's bytes with Range support, so videos can play and seek in the app.
export const GET = handler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  await assertInsideRoot(id);
  const range = req.headers.get("range");
  const res = await driveFetch(`/files/${encodeURIComponent(id)}`, {
    query: { alt: "media" },
    headers: range ? { Range: range } : {},
  });
  const headers = new Headers();
  for (const h of ["content-type", "content-length", "content-range", "accept-ranges", "etag"]) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", "private, max-age=3600");
  if (req.nextUrl.searchParams.get("download")) headers.set("content-disposition", "attachment");
  return new Response(res.body, { status: res.status, headers });
});
