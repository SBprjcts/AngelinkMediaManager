import { NextRequest, NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { assertInsideRoot, getFile, updateFile } from "@/lib/drive";
import { config } from "@/lib/config";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handler(async (_req: NextRequest, ctx: Ctx) => {
  const { id } = await ctx.params;
  await assertInsideRoot(id);
  return NextResponse.json(await getFile(id));
});

// Rename and/or move.
export const PATCH = handler(async (req: NextRequest, ctx: Ctx) => {
  const { id } = await ctx.params;
  const { name, moveTo } = await req.json();
  await assertInsideRoot(id);
  let move;
  if (moveTo) {
    await assertInsideRoot(moveTo);
    const f = await getFile(id);
    move = { addParents: moveTo, removeParents: (f.parents || []).join(",") };
  }
  return NextResponse.json(await updateFile(id, name ? { name } : {}, move));
});

// Moves to the Drive trash (recoverable for 30 days), never a permanent delete.
export const DELETE = handler(async (_req: NextRequest, ctx: Ctx) => {
  const { id } = await ctx.params;
  if (id === config.driveRootId()) return NextResponse.json({ error: "The main folder can't be deleted" }, { status: 400 });
  await assertInsideRoot(id);
  return NextResponse.json(await updateFile(id, { trashed: true }));
});
