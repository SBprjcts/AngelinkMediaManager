import { NextRequest, NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { assertInsideRoot, getFile } from "@/lib/drive";
import { getAccessToken } from "@/lib/session";
import { cleanSeenTexts } from "@/lib/catalogue";
import { FONT_KEYS, fontListForAI } from "@/lib/fonts";
import { CHAT_MODEL, FAST_MODEL, generate, textOf, GeminiError, type Part } from "@/lib/gemini";

export const maxDuration = 60;

const PROMPT = `You are cataloguing media for Angelink, a Y2K pink Italian charm bracelet brand.
Describe what is shown so a social media editor can find it later: subjects (charms, bracelets, hands, packaging, people), setting, colours, camera angle, motion, mood, any text on screen, and whether it looks like raw footage or a finished edit.
Reply as JSON: {"description": "<1-2 sentences, max 45 words>", "tags": ["<3-8 short tags>"]}`;

const MOMENTS_PROMPT = `The frames below were taken at the times shown (seconds into the video). Also list the distinct moments an editor might cut, using those times: merge neighbouring frames that show the same thing.
Reply as JSON: {"description": "<1-2 sentences, max 45 words>", "tags": ["<3-8 short tags>"], "moments": [{"t": <seconds>, "d": "<what happens, max 10 words>"}]}`;

const TEXT_PROMPT = () => `This is finished content. Read every text overlay added in editing (ignore text printed on products, packaging or signs) so an editor can recreate it exactly:
- "text": the exact wording, same capitalisation and line breaks (\n), with every emoji copied as the real emoji character in the same place (e.g. "obsessed 💗✨"). Never describe an emoji in words.
- "font": the closest match from this list (judge by letter shapes: weight, width, rounded vs geometric, serif, script, monospace, caps, glow):
${fontListForAI()}
- "color": letter colour as #rrggbb; "bg": colour of a box/highlight behind the text as #rrggbb, or null; "outline": true if the letters have a contrasting stroke.
- "size": font size in pixels if the video were 1080 px wide (small ≈ 50, medium ≈ 80, big ≈ 120, huge ≈ 170).
- "x", "y": centre of the text block as fractions of width and height (0-1).
- "start", "end": seconds when it appears and disappears (use the frame times; omit if unknown).
- "anim": "pop", "fade", "slide" or "none" (best guess).
Add "texts": [ ... ] to the JSON (empty list if there's no added text).`;

// Describes one photo or video. Videos send a few frames from the browser; photos use Drive's thumbnail.
export const POST = handler(async (req: NextRequest) => {
  const { fileId, frames, times, duration, readText } = (await req.json()) as { fileId: string; frames?: string[]; times?: number[]; duration?: number; readText?: boolean };
  const timed = !!(times?.length && frames && (frames.length > 4 || readText));
  await assertInsideRoot(fileId);
  const f = await getFile(fileId);
  const images: Part[] = [];
  (frames || []).slice(0, 16).forEach((fr, i) => {
    if (timed) images.push({ text: `Frame at ${Math.round((times![i] ?? 0) * 10) / 10}s:` });
    images.push({ inlineData: { mimeType: "image/jpeg", data: fr.replace(/^data:image\/\w+;base64,/, "") } });
  });
  if (!images.length && f.thumbnailLink) {
    const r = await fetch(f.thumbnailLink.replace(/=s\d+$/, readText ? "=s1280" : "=s768"), { headers: { Authorization: `Bearer ${await getAccessToken()}` } });
    if (r.ok) images.push({ inlineData: { mimeType: r.headers.get("content-type") || "image/jpeg", data: Buffer.from(await r.arrayBuffer()).toString("base64") } });
  }
  if (!images.length) return NextResponse.json({ description: `${f.name} (no preview available)`, tags: [], ...(duration ? { durationSec: duration } : {}) });
  try {
    const out = await generate({
      // Reading fonts and colours needs the sharper model.
      model: readText ? CHAT_MODEL() : FAST_MODEL(),
      json: true,
      temperature: 0.2,
      contents: [{ role: "user", parts: [{ text: `${PROMPT}${timed ? `\n${MOMENTS_PROMPT}` : ""}${readText ? `\n${TEXT_PROMPT()}` : ""}\nFile name: ${f.name}${duration ? ` (${Math.round(duration)}s long)` : ""}${frames?.length ? " (frames sampled across the video)" : ""}` }, ...images] }],
    });
    const j = JSON.parse(textOf(out));
    return NextResponse.json({
      description: String(j.description || "").slice(0, 400),
      tags: Array.isArray(j.tags) ? j.tags.slice(0, 8) : [],
      ...(timed && Array.isArray(j.moments) ? { moments: j.moments } : {}),
      ...(duration ? { durationSec: duration } : {}),
      ...(readText ? { texts: cleanSeenTexts(j.texts, FONT_KEYS), textRead: true } : {}),
    });
  } catch (e) {
    if (e instanceof GeminiError) return NextResponse.json({ error: e.message }, { status: e.status === 429 || e.status === 503 ? 429 : 502 });
    throw e;
  }
});
