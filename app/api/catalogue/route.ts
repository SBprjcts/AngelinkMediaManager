import { NextRequest, NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { readCatalogue, syncCatalogue, writeCatalogue } from "@/lib/catalogue";

export const maxDuration = 60;

// Syncs the catalogue with the Drive and reports which files still need a description.
export const GET = handler(async () => {
  const { cat, fileId, pending, folders } = await syncCatalogue();
  await writeCatalogue(cat, fileId);
  const items = Object.values(cat.items);
  return NextResponse.json({
    total: items.filter((i) => i.kind === "video" || i.kind === "photo").length,
    described: items.filter((i) => i.description).length,
    pending: pending.map((id) => ({ id, kind: cat.items[id].kind, name: cat.items[id].name, durationSec: cat.items[id].durationSec })),
    folders,
  });
});

// Saves AI descriptions: { updates: { [fileId]: { description, tags } } }
export const POST = handler(async (req: NextRequest) => {
  const { updates } = (await req.json()) as { updates: Record<string, { description: string; tags?: string[] }> };
  const { cat, fileId } = await readCatalogue();
  for (const [id, u] of Object.entries(updates || {})) {
    if (cat.items[id]) cat.items[id] = { ...cat.items[id], description: u.description.slice(0, 400), tags: (u.tags || []).slice(0, 12) };
  }
  await writeCatalogue(cat, fileId);
  return NextResponse.json({ ok: true });
});
