import { NextRequest, NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { assertInsideRoot, listFolder, pathTo } from "@/lib/drive";
import { config } from "@/lib/config";

export const GET = handler(async (req: NextRequest) => {
  const folder = req.nextUrl.searchParams.get("folder") || config.driveRootId();
  await assertInsideRoot(folder);
  const [files, path] = await Promise.all([listFolder(folder), pathTo(folder)]);
  return NextResponse.json({ folder, path, files: files.filter((f) => f.name !== "_angelink-catalogue.json") });
});
