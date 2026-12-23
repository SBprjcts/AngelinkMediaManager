import { NextRequest, NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { FOLDER, listAll, type DriveFile } from "@/lib/drive";

// Smart views and search across everything under the root folder.
export const GET = handler(async (req: NextRequest) => {
  const view = req.nextUrl.searchParams.get("view") || "recent"; // recent | videos | photos | audio | media | docs | search
  const text = (req.nextUrl.searchParams.get("q") || "").toLowerCase().trim();
  const all = (await listAll()).filter((f) => f.mimeType !== FOLDER || view === "search");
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
