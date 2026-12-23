import { NextRequest, NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { FOLDER, listAll, type DriveFile } from "@/lib/drive";

// Smart views and search across everything under the root folder.
export const GET = handler(async (req: NextRequest) => {
  const view = req.nextUrl.searchParams.get("view") || "recent"; // recent | videos | photos | audio | media | docs | search
  const text = (req.nextUrl.searchParams.get("q") || "").toLowerCase().trim();
  const everything = await listAll();
  const byId = new Map(everything.map((f) => [f.id, f]));
  // ?raw=1 keeps only files inside a folder with "raw" in its name (usable footage).
  const inRaw = (f: DriveFile) => {
    let p = f.parents?.[0];
    for (let i = 0; p && i < 20; i++) {
      const parent = byId.get(p);
      if (!parent) return false;
      if (/raw/i.test(parent.name)) return true;
      p = parent.parents?.[0];
    }
    return false;
  };
  const rawOnly = req.nextUrl.searchParams.get("raw") === "1" && everything.some((f) => f.mimeType === FOLDER && /raw/i.test(f.name));
  const all = everything.filter((f) => (f.mimeType !== FOLDER || view === "search") && (!rawOnly || inRaw(f)));
  const is = (f: DriveFile, kind: string) =>
    kind === "videos" ? f.mimeType.startsWith("video/")
    : kind === "audio" ? f.mimeType.startsWith("audio/")
    : kind === "media" ? f.mimeType.startsWith("video/") || f.mimeType.startsWith("image/")
    : kind === "photos" ? f.mimeType.startsWith("image/")
    : kind === "docs" ? f.mimeType.startsWith("application/vnd.google-apps.") && f.mimeType !== FOLDER || f.mimeType === "application/pdf" || f.mimeType.startsWith("text/")
    : true;
  let files = all.filter((f) => is(f, view) && f.name !== "_angelink-catalogue.json");
  if (view === "search") files = files.filter((f) => f.name.toLowerCase().includes(text));
  files.sort((a, b) => (b.createdTime || "").localeCompare(a.createdTime || ""));
  if (view === "recent") files = files.slice(0, 60);
  return NextResponse.json({ files });
});
