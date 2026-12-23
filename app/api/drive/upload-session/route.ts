import { NextRequest, NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { assertInsideRoot, startUpload } from "@/lib/drive";

// Opens a resumable upload. The browser then sends the file straight to Google,
// so large videos never pass through Vercel.
export const POST = handler(async (req: NextRequest) => {
  const { parentId, name, mimeType, size } = await req.json();
  await assertInsideRoot(parentId);
  const origin = req.headers.get("origin") || req.nextUrl.origin;
  const url = await startUpload({ parentId, name, mimeType, size, origin });
  return NextResponse.json({ url });
});
