import { NextRequest, NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { assertInsideRoot, exportDocText } from "@/lib/drive";

export const GET = handler(async (_req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  await assertInsideRoot(id);
  return NextResponse.json({ text: await exportDocText(id) });
});
