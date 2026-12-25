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
  rotate?: number; // degrees
  align?: "left" | "center" | "right";
  opacity?: number; // 0..1
  spacing?: number; // letter spacing, in fractions of the font size
  shadow?: boolean; // undefined = automatic (shadow when there's no box or outline)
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
export function normalizePlan(raw: Partial<EditPlan> & Record<string, unknown>, known: Record<string, { kind: string; durationSec?: number; name?: string }>, opts: { layout?: boolean } = {}): EditPlan {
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
      // When Drive doesn't report a length (common for iPhone .MOV files), keep cuts short.
      const known = !!k.durationSec;
      const dur = k.durationSec || 120;
      const start = clamp(num(c.start, 0), 0, Math.max(0, dur - 0.3));
      const maxLen = opts.layout ? 15 : known ? dur : 30;
      const end = clamp(num(c.end, start + 3), start + 0.3, Math.min(dur, start + maxLen));
      clips.push({ id: c.id || uid(), fileId: c.fileId!, name: k.name, kind, start, end, zoom: !!c.zoom });
    }
  }
  if (opts.layout) {
    // AI-made videos stay social-length: at most 90 seconds in total.
    let left = 90;
    for (let i = 0; i < clips.length; i++) {
      const len = clips[i].end - clips[i].start;
      if (left <= 0.3) { clips.length = i; break; }
      if (len > left) clips[i].end = clips[i].start + left;
      left -= clips[i].end - clips[i].start;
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
    ...(t.rotate ? { rotate: clamp(num(t.rotate, 0), -180, 180) } : {}),
    ...(t.align === "left" || t.align === "right" ? { align: t.align } : {}),
    ...(t.opacity != null && t.opacity < 1 ? { opacity: clamp(num(t.opacity, 1), 0.1, 1) } : {}),
    ...(t.spacing ? { spacing: clamp(num(t.spacing, 0), -0.1, 0.5) } : {}),
    ...(typeof t.shadow === "boolean" ? { shadow: t.shadow } : {}),
  })).filter((t) => t.text);
  const a = (raw.audio || {}) as Partial<EditPlan["audio"]>;
  const musicOk = a.musicFileId && known[a.musicFileId]?.kind === "audio";
  return {
    ...(opts.layout ? { texts: layoutTexts(texts, format) } : { texts }),
    id: typeof raw.id === "string" && raw.id ? raw.id : uid(),
    title: String(raw.title || "Untitled edit").slice(0, 80),
    platform: raw.platform === "instagram" || raw.platform === "tiktok" ? raw.platform : "other",
    format,
    style: typeof raw.style === "string" ? raw.style : undefined,
    clips,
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

// Rough height of a text layer on a 1080-wide frame (matches the renderer's wrapping closely enough).
function textBox(tl: TextLayer, H: number) {
  const charW = tl.size * 0.56;
  const perLine = Math.max(4, Math.floor((1080 * 0.86) / charW));
  const lines = tl.text.split("\n").reduce((n, para) => n + Math.max(1, Math.ceil(para.length / perLine)), 0);
  const h = (lines * tl.size * 1.18 + tl.size * 0.6) / H; // as a fraction of the frame height
  return { top: tl.y - h / 2, bottom: tl.y + h / 2, h };
}

/**
 * Stops text layers from covering each other. Texts that share the screen at the same time
 * either play one after the other (when one clearly starts later in the same spot) or are
 * stacked into free space. Keeps everything inside the 9:16 safe area.
 */
export function layoutTexts(texts: TextLayer[], format: Format): TextLayer[] {
  const H = FORMAT_SIZE[format][1] * (1080 / FORMAT_SIZE[format][0]);
  const [minY, maxY] = format === "9:16" ? [0.1, 0.8] : [0.06, 0.94];
  const out = texts.map((t) => ({ ...t })).sort((a, b) => a.start - b.start);
  const overlapsTime = (a: TextLayer, b: TextLayer) => a.start < b.end - 0.05 && b.start < a.end - 0.05;
  const overlapsSpace = (a: TextLayer, b: TextLayer) => {
    const A = textBox(a, H), B = textBox(b, H);
    return A.top < B.bottom && B.top < A.bottom && Math.abs(a.x - b.x) < 0.45;
  };
  for (let i = 0; i < out.length; i++) {
    const cur = out[i];
    for (let j = 0; j < i; j++) {
      const prev = out[j];
      if (!overlapsTime(prev, cur) || !overlapsSpace(prev, cur)) continue;
      // Later text in the same spot: end the earlier one when the new one appears.
      if (cur.start - prev.start >= 0.4) prev.end = Math.max(prev.start + 0.4, cur.start);
    }
    // Still clashing with something on screen at the same time: move into free space.
    const clashes = () => out.slice(0, i).filter((o) => overlapsTime(o, cur) && overlapsSpace(o, cur));
    if (clashes().length) {
      const h = textBox(cur, H).h;
      const candidates: number[] = [];
      for (let y = minY + h / 2; y <= maxY - h / 2 + 1e-6; y += 0.02) candidates.push(Math.round(y * 1000) / 1000);
      candidates.sort((a, b) => Math.abs(a - cur.y) - Math.abs(b - cur.y));
      const free = candidates.find((y) => { cur.y = y; return !clashes().length; });
      if (free === undefined) {
        // No room: shrink a little and play it after the busiest text instead.
        const last = Math.max(...out.slice(0, i).filter((o) => overlapsTime(o, cur)).map((o) => o.end));
        if (last < cur.end - 0.4) cur.start = last; else cur.size = Math.max(36, Math.round(cur.size * 0.8));
      }
    }
    const b = textBox(cur, H);
    if (b.top < minY) cur.y = Math.min(maxY, cur.y + (minY - b.top));
    if (b.bottom > maxY) cur.y = Math.max(minY, cur.y - (b.bottom - maxY));
  }
  return out;
}
