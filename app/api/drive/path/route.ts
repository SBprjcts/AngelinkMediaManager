import { NextRequest, NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { assertInsideRoot, pathTo } from "@/lib/drive";

export const GET = handler(async (req: NextRequest) => {
  const id = req.nextUrl.searchParams.get("id") || "";
  await assertInsideRoot(id);
  return NextResponse.json({ path: await pathTo(id) });
});
