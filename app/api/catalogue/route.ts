import { NextRequest, NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { cleanSeenTexts, isRawPath, readCatalogue, syncCatalogue, writeCatalogue } from "@/lib/catalogue";
import { FONT_KEYS } from "@/lib/fonts";

export const maxDuration = 60;

// Syncs the catalogue with the Drive and reports which files still need a description.
export const GET = handler(async () => {
  const { cat, fileId, pending, folders } = await syncCatalogue();
  await writeCatalogue(cat, fileId);
  const items = Object.values(cat.items);
  return NextResponse.json({
    total: items.filter((i) => i.kind === "video" || i.kind === "photo").length,
    pending: pending.map((id) => ({ id, kind: cat.items[id].kind, name: cat.items[id].name, durationSec: cat.items[id].durationSec, raw: isRawPath(cat.items[id].path) })),
    described: items.filter((i) => i.description).length,
    folders,
  });
});

// Saves AI descriptions: { updates: { [fileId]: { description, tags } } }
export const POST = handler(async (req: NextRequest) => {
  const { updates } = (await req.json()) as { updates: Record<string, { description: string; tags?: string[]; moments?: { t: number; d: string }[]; durationSec?: number; texts?: unknown; textRead?: boolean }> };
  const { cat, fileId } = await readCatalogue();
  for (const [id, u] of Object.entries(updates || {})) {
    if (!cat.items[id]) continue;
    const moments = Array.isArray(u.moments)
      ? u.moments.filter((m) => isFinite(m.t) && m.d).slice(0, 16).map((m) => ({ t: Math.round(m.t * 10) / 10, d: String(m.d).slice(0, 80) }))
      : undefined;
    cat.items[id] = {
      ...cat.items[id],
      description: u.description.slice(0, 400),
      tags: (u.tags || []).slice(0, 12),
      ...(moments ? { moments } : {}),
      ...(u.durationSec && !cat.items[id].durationSec ? { durationSec: Math.round(u.durationSec * 10) / 10 } : {}),
      detail: 2,
      ...(u.textRead ? { texts: cleanSeenTexts(u.texts, FONT_KEYS), textRead: true } : {}),
    };
  }
  await writeCatalogue(cat, fileId);
  return NextResponse.json({ ok: true });
});
