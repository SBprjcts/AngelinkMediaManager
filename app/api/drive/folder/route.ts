import { NextRequest, NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { assertInsideRoot, createFolder } from "@/lib/drive";

export const POST = handler(async (req: NextRequest) => {
  const { parentId, name } = await req.json();
  if (!name?.trim()) return NextResponse.json({ error: "Give the folder a name" }, { status: 400 });
  await assertInsideRoot(parentId);
  return NextResponse.json(await createFolder(parentId, name.trim()));
});
