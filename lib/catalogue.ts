import "server-only";
import { config } from "./config";
import { driveFetch, listAll, listFolder, FOLDER, type DriveFile } from "./drive";
import { getAccessToken } from "./session";

// The catalogue is one JSON file in the root Drive folder. It holds a short AI description of
// every photo and video, so the chat knows the whole Drive without re-reading it each time.
export const CATALOGUE_NAME = "_angelink-catalogue.json";

export type CatalogueItem = {
  id: string;
  name: string;
  path: string; // folder path from the root, e.g. "Raw Videos" or "Uploaded Content - Dec 2026/TikTok"
  mimeType: string;
  kind: "video" | "photo" | "doc" | "audio" | "other";
  createdTime?: string;
  modifiedTime?: string;
  size?: number;
  durationSec?: number;
  width?: number;
  height?: number;
  description?: string;
  tags?: string[];
  moments?: { t: number; d: string }[]; // timestamped moments for longer videos
  detail?: number; // 2 = studied with timestamps (or short enough not to need them)
  texts?: SeenText[]; // on-screen text read from finished/reference videos and posts
  textRead?: boolean; // true once the on-screen text pass has run
};
export type Catalogue = { version: 1; updated: string; items: Record<string, CatalogueItem>; folders?: { id: string; name: string; path: string }[] };

const kindOf = (m: string): CatalogueItem["kind"] =>
  m.startsWith("video/") ? "video" : m.startsWith("image/") ? "photo" : m.startsWith("audio/") ? "audio"
  : m === "application/vnd.google-apps.document" ? "doc" : "other";

async function findCatalogueFile(): Promise<DriveFile | undefined> {
  return (await listFolder(config.driveRootId())).find((f) => f.name === CATALOGUE_NAME);
}

export async function readCatalogue(): Promise<{ cat: Catalogue; fileId?: string }> {
  const f = await findCatalogueFile();
  if (!f) return { cat: { version: 1, updated: new Date(0).toISOString(), items: {} } };
  const res = await driveFetch(`/files/${f.id}`, { query: { alt: "media" } });
  try {
    return { cat: (await res.json()) as Catalogue, fileId: f.id };
  } catch {
    return { cat: { version: 1, updated: new Date(0).toISOString(), items: {} }, fileId: f.id };
  }
}

export async function writeCatalogue(cat: Catalogue, fileId?: string) {
  cat.updated = new Date().toISOString();
  const token = await getAccessToken();
  const json = JSON.stringify(cat);
  if (fileId) {
    const res = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media&supportsAllDrives=true`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: json,
    });
    if (!res.ok) throw new Error(`Couldn't save the catalogue (${res.status})`);
    return fileId;
  }
  const boundary = "amm" + Math.random().toString(36).slice(2);
  const body = `--${boundary}\r\nContent-Type: application/json\r\n\r\n` +
    JSON.stringify({ name: CATALOGUE_NAME, parents: [config.driveRootId()], description: "Angelink Media Manager's index of the Drive. Safe to delete; it rebuilds." }) +
    `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${json}\r\n--${boundary}--`;
  const res = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
  if (!res.ok) throw new Error(`Couldn't create the catalogue (${res.status})`);
  return (await res.json()).id as string;
}

/**
 * Brings the catalogue in line with the Drive: adds new files, refreshes paths and names,
 * drops deleted files. Returns the catalogue plus the ids that still need an AI description.
 */
export async function syncCatalogue() {
  const [{ cat, fileId }, all] = await Promise.all([readCatalogue(), listAll()]);
  const root = config.driveRootId();
  const byId = new Map(all.map((f) => [f.id, f]));
  const pathOf = (f: DriveFile): string => {
    const names: string[] = [];
    let p = f.parents?.[0];
    for (let i = 0; p && p !== root && i < 20; i++) {
      const parent = byId.get(p);
      if (!parent) break;
      names.unshift(parent.name);
      p = parent.parents?.[0];
    }
    return names.join("/") || "(top)";
  };
  const items: Record<string, CatalogueItem> = {};
  for (const f of all) {
    if (f.mimeType === FOLDER || f.name === CATALOGUE_NAME) continue;
    const prev = cat.items[f.id];
    const changed = prev && prev.modifiedTime !== f.modifiedTime && kindOf(f.mimeType) !== "doc";
    items[f.id] = {
      ...(changed ? {} : prev),
      id: f.id,
      name: f.name,
      path: pathOf(f),
      mimeType: f.mimeType,
      kind: kindOf(f.mimeType),
      createdTime: f.createdTime,
      modifiedTime: f.modifiedTime,
      size: f.size ? Number(f.size) : undefined,
      durationSec: f.videoMediaMetadata?.durationMillis ? Math.round(Number(f.videoMediaMetadata.durationMillis) / 100) / 10 : (changed ? undefined : prev?.durationSec),
      width: f.videoMediaMetadata?.width || f.imageMediaMetadata?.width,
      height: f.videoMediaMetadata?.height || f.imageMediaMetadata?.height,
    };
  }
  // Needs (re)studying: anything without a description, plus videos that are long or of unknown
  // length and haven't had the timestamped pass yet.
  // Finished/reference content (anything outside the raw folder) also gets its on-screen text read.
  const needs = (i: CatalogueItem) =>
    (i.kind === "video" || i.kind === "photo") &&
    (!i.description ||
      (i.kind === "video" && (i.detail || 0) < 2 && (!i.durationSec || i.durationSec > 20)) ||
      (!isRawPath(i.path) && !i.textRead));
  const pending = Object.values(items).filter(needs).map((i) => i.id);
  const folders = all.filter((f) => f.mimeType === FOLDER).map((f) => ({ id: f.id, name: f.name, path: pathOf(f) === "(top)" ? f.name : `${pathOf(f)}/${f.name}` }));
  const next: Catalogue = { version: 1, updated: cat.updated, items, folders };
  return { cat: next, fileId, pending, folders };
}

/** One piece of on-screen text as seen in a finished video, in the editor's own terms. */
export type SeenText = { text: string; font: string; color: string; bg: string | null; outline: boolean; size: number; x: number; y: number; start?: number; end?: number; anim?: string };

export const isRawPath = (path: string) => /raw/i.test(path || "");

const hex = (v: unknown) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : null);
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** Cleans the AI's reading of on-screen text into safe editor values. */
export function cleanSeenTexts(raw: unknown, fontKeys: string[]): SeenText[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 12).flatMap((r) => {
    const o = (r || {}) as Record<string, unknown>;
    const text = String(o.text || "").slice(0, 160).trim();
    if (!text) return [];
    const font = fontKeys.includes(String(o.font)) ? String(o.font) : fontKeys[0];
    const t: SeenText = {
      text, font,
      color: hex(o.color) || "#ffffff",
      bg: hex(o.bg),
      outline: !!o.outline,
      size: Math.round(num(o.size, 24, 260, 80)),
      x: Math.round(num(o.x, 0, 1, 0.5) * 100) / 100,
      y: Math.round(num(o.y, 0, 1, 0.3) * 100) / 100,
    };
    if (typeof o.start === "number") t.start = Math.round(num(o.start, 0, 600, 0) * 10) / 10;
    if (typeof o.end === "number") t.end = Math.round(num(o.end, 0, 600, 0) * 10) / 10;
    if (["none", "pop", "fade", "slide"].includes(String(o.anim))) t.anim = String(o.anim);
    return [t];
  });
}

const fmtT = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// A compact text version of the catalogue for the chat model.
export function catalogueSummary(cat: Catalogue, folders: { path: string }[]) {
  const items = Object.values(cat.items).sort((a, b) => (b.createdTime || "").localeCompare(a.createdTime || ""));
  const lines = items.map((i) =>
    [
      i.id,
      i.kind,
      `${i.path}/${i.name}`,
      i.createdTime?.slice(0, 10),
      i.durationSec ? `${i.durationSec}s` : "",
      i.width && i.height ? `${i.width}x${i.height}` : "",
      i.description ? `“${i.description}”` : "",
      i.moments?.length ? `moments: ${i.moments.slice(0, 12).map((m) => `${fmtT(m.t)} ${m.d}`).join("; ")}` : "",
      i.texts?.length
        ? `on-screen text: ${i.texts.slice(0, 6).map((x) => `"${x.text}" [${x.font} ${x.color}${x.bg ? ` box ${x.bg}` : ""}${x.outline ? " outline" : ""} ${x.size}px x${x.x} y${x.y}${x.start != null ? ` ${x.start}-${x.end ?? "?"}s` : ""}${x.anim ? ` ${x.anim}` : ""}]`).join("; ")}`
        : "",
    ].filter(Boolean).join(" | "),
  );
  return `FOLDERS:\n${folders.map((f) => "- " + f.path).join("\n")}\n\nFILES (newest first; id | kind | path | uploaded | length | size | description):\n${lines.join("\n")}`;
}
