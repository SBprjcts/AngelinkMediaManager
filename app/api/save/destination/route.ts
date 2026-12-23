import { NextRequest, NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { ensureCurrentMonth } from "@/lib/months";
import { listAll, listFolder, FOLDER } from "@/lib/drive";
import { config } from "@/lib/config";

// Suggests where to save a creation (this month's folder → the platform's subfolder)
// and lists every folder so the user can pick another.
export const GET = handler(async (req: NextRequest) => {
  const platform = (req.nextUrl.searchParams.get("platform") || "").toLowerCase();
  const root = config.driveRootId();
  const month = await ensureCurrentMonth().catch(() => null);
  let suggested: { id: string; path: string } | null = null;
  if (month) {
    const subs = (await listFolder(month.folder.id)).filter((f) => f.mimeType === FOLDER);
    const match = platform && subs.find((s) => s.name.toLowerCase().includes(platform));
    suggested = match ? { id: match.id, path: `${month.folder.name}/${match.name}` } : { id: month.folder.id, path: month.folder.name };
  }
  const all = (await listAll()).filter((f) => f.mimeType === FOLDER);
  const byId = new Map(all.map((f) => [f.id, f]));
  const pathOf = (id: string): string => {
    const f = byId.get(id);
    if (!f) return "";
    const p = f.parents?.[0];
    return p && p !== root ? `${pathOf(p)}/${f.name}` : f.name;
  };
  const folders = [{ id: root, path: "Angelink Socials (top)" }, ...all.map((f) => ({ id: f.id, path: pathOf(f.id) })).sort((a, b) => a.path.localeCompare(b.path))];
  return NextResponse.json({ suggested, folders });
});
