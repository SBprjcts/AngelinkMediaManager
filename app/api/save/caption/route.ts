import { NextRequest, NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { appendToDoc, assertInsideRoot, createDoc, listFolder } from "@/lib/drive";

// Adds a saved video's caption to the captions doc in the same folder (or makes one).
export const POST = handler(async (req: NextRequest) => {
  const { folderId, title, caption, platform } = await req.json();
  if (!caption?.trim()) return NextResponse.json({ ok: true, skipped: true });
  await assertInsideRoot(folderId);
  const date = new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric", year: "numeric" });
  const entry = `${title} (${date})\n${caption.trim()}`;
  const doc = (await listFolder(folderId)).find((f) => f.mimeType === "application/vnd.google-apps.document" && /caption/i.test(f.name));
  if (doc) {
    await appendToDoc(doc.id, entry);
    return NextResponse.json({ ok: true, docId: doc.id, docName: doc.name });
  }
  const name = platform === "tiktok" ? "TikTok captions" : platform === "instagram" ? "Instagram captions" : "Captions";
  const created = await createDoc(folderId, name, entry);
  return NextResponse.json({ ok: true, docId: created.id, docName: created.name });
});
