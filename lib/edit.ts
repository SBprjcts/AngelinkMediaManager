// The edit plan: a small JSON description of a video. The AI writes it, the editor
// lets people tweak it, and the browser renders it into an MP4.
import { FONT_KEYS, DEFAULT_FONT } from "./fonts";

export type Format = "9:16" | "1:1" | "4:5" | "16:9";
export type Anim = "none" | "pop" | "fade" | "slide";

export type Clip = {
  id: string;
  fileId: string;
  name?: string;
  kind: "video" | "photo";
  start: number; // seconds into the source (photos: 0)
  end: number; // seconds into the source (photos: how long it shows)
  zoom?: boolean; // slow push-in
};

export type TextLayer = {
  id: string;
  text: string;
  font: string; // a key from FONTS
  size: number; // pixels on a 1080-wide frame
  color: string;
  bg: string | null; // background box colour, or null
  outline: boolean;
  x: number; // centre, 0..1 across
  y: number; // centre, 0..1 down
  start: number; // seconds on the final video
  end: number;
  anim: Anim;
};

export type EditPlan = {
  id: string;
  title: string;
  platform: "instagram" | "tiktok" | "other";
  format: Format;
  style?: string;
  clips: Clip[];
  texts: TextLayer[];
  audio: { original: boolean; originalVolume: number; musicFileId: string | null; musicStart: number; musicVolume: number };
  transition: "cut" | "fade";
  filter?: "none" | "warm" | "pink" | "bright" | "bw";
  caption?: string;
};

export const FORMAT_SIZE: Record<Format, [number, number]> = {
  "9:16": [1080, 1920],
  "1:1": [1080, 1080],
  "4:5": [1080, 1350],
  "16:9": [1920, 1080],
};

export const PINKS = ["#ffffff", "#000000", "#b3175e", "#e24d93", "#ff8fc1", "#fbd9e8", "#ffd700", "#3d0b27"];

export const uid = () => Math.random().toString(36).slice(2, 9);
export const planDuration = (p: EditPlan) => p.clips.reduce((s, c) => s + Math.max(0, c.end - c.start), 0);

const num = (v: unknown, d: number) => (typeof v === "number" && isFinite(v) ? v : typeof v === "string" && isFinite(+v) ? +v : d);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/**
 * Cleans up a plan coming from the AI (or an older save): fills defaults, clamps numbers,
 * drops clips whose files are unknown. `durations` maps fileId → source length in seconds.
 */
export function normalizePlan(raw: Partial<EditPlan> & Record<string, unknown>, known: Record<string, { kind: string; durationSec?: number; name?: string }>): EditPlan {
  const format = (["9:16", "1:1", "4:5", "16:9"] as Format[]).includes(raw.format as Format) ? (raw.format as Format) : "9:16";
  const clips: Clip[] = [];
  for (const c of (Array.isArray(raw.clips) ? raw.clips : []) as Partial<Clip>[]) {
    const k = c.fileId ? known[c.fileId] : undefined;
    if (!k || (k.kind !== "video" && k.kind !== "photo")) continue;
    const kind = k.kind as "video" | "photo";
    if (kind === "photo") {
      const len = clamp(num(c.end, 3) - num(c.start, 0) || 3, 0.5, 15);
      clips.push({ id: c.id || uid(), fileId: c.fileId!, name: k.name, kind, start: 0, end: len, zoom: c.zoom ?? true });
    } else {
      const dur = k.durationSec || 600;
      const start = clamp(num(c.start, 0), 0, Math.max(0, dur - 0.3));
      const end = clamp(num(c.end, start + 3), start + 0.3, dur);
      clips.push({ id: c.id || uid(), fileId: c.fileId!, name: k.name, kind, start, end, zoom: !!c.zoom });
    }
  }
  const total = clips.reduce((s, c) => s + c.end - c.start, 0) || 1;
  const texts: TextLayer[] = ((Array.isArray(raw.texts) ? raw.texts : []) as Partial<TextLayer>[]).map((t) => ({
    id: t.id || uid(),
    text: String(t.text ?? "").slice(0, 300),
    font: FONT_KEYS.includes(String(t.font)) ? String(t.font) : DEFAULT_FONT,
    size: clamp(num(t.size, 72), 20, 260),
    color: typeof t.color === "string" ? t.color : "#ffffff",
    bg: typeof t.bg === "string" && t.bg ? t.bg : null,
    outline: !!t.outline,
    x: clamp(num(t.x, 0.5), 0, 1),
    y: clamp(num(t.y, 0.5), 0, 1),
    start: clamp(num(t.start, 0), 0, total),
    end: clamp(num(t.end, total), 0.2, total),
    anim: (["none", "pop", "fade", "slide"] as Anim[]).includes(t.anim as Anim) ? (t.anim as Anim) : "pop",
  })).filter((t) => t.text);
  const a = (raw.audio || {}) as Partial<EditPlan["audio"]>;
  const musicOk = a.musicFileId && known[a.musicFileId]?.kind === "audio";
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : uid(),
    title: String(raw.title || "Untitled edit").slice(0, 80),
    platform: raw.platform === "instagram" || raw.platform === "tiktok" ? raw.platform : "other",
    format,
    style: typeof raw.style === "string" ? raw.style : undefined,
    clips,
    texts,
    audio: {
      original: a.original ?? true,
      originalVolume: clamp(num(a.originalVolume, 1), 0, 1),
      musicFileId: musicOk ? a.musicFileId! : null,
      musicStart: Math.max(0, num(a.musicStart, 0)),
      musicVolume: clamp(num(a.musicVolume, 0.7), 0, 1),
    },
    transition: raw.transition === "fade" ? "fade" : "cut",
    filter: (["none", "warm", "pink", "bright", "bw"] as const).includes(raw.filter as never) ? (raw.filter as EditPlan["filter"]) : "none",
    caption: typeof raw.caption === "string" ? raw.caption.slice(0, 2200) : undefined,
  };
}
