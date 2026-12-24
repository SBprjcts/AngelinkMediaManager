import { NextRequest, NextResponse } from "next/server";
import { handler } from "@/lib/api";
import { assertInsideRoot, getFile } from "@/lib/drive";
import { getAccessToken } from "@/lib/session";
import { FAST_MODEL, generate, textOf, GeminiError, type Part } from "@/lib/gemini";

export const maxDuration = 60;

const PROMPT = `You are cataloguing media for Angelink, a Y2K pink Italian charm bracelet brand.
Describe what is shown so a social media editor can find it later: subjects (charms, bracelets, hands, packaging, people), setting, colours, camera angle, motion, mood, any text on screen, and whether it looks like raw footage or a finished edit.
Reply as JSON: {"description": "<1-2 sentences, max 45 words>", "tags": ["<3-8 short tags>"]}`;

const MOMENTS_PROMPT = `The frames below were taken at the times shown (seconds into the video). Also list the distinct moments an editor might cut, using those times: merge neighbouring frames that show the same thing.
Reply as JSON: {"description": "<1-2 sentences, max 45 words>", "tags": ["<3-8 short tags>"], "moments": [{"t": <seconds>, "d": "<what happens, max 10 words>"}]}`;

// Describes one photo or video. Videos send a few frames from the browser; photos use Drive's thumbnail.
export const POST = handler(async (req: NextRequest) => {
  const { fileId, frames, times, duration } = (await req.json()) as { fileId: string; frames?: string[]; times?: number[]; duration?: number };
  const timed = !!(times?.length && frames && frames.length > 4);
  await assertInsideRoot(fileId);
  const f = await getFile(fileId);
  const images: Part[] = [];
  (frames || []).slice(0, 16).forEach((fr, i) => {
    if (timed) images.push({ text: `Frame at ${Math.round((times![i] ?? 0) * 10) / 10}s:` });
    images.push({ inlineData: { mimeType: "image/jpeg", data: fr.replace(/^data:image\/\w+;base64,/, "") } });
  });
  if (!images.length && f.thumbnailLink) {
    const r = await fetch(f.thumbnailLink.replace(/=s\d+$/, "=s768"), { headers: { Authorization: `Bearer ${await getAccessToken()}` } });
    if (r.ok) images.push({ inlineData: { mimeType: r.headers.get("content-type") || "image/jpeg", data: Buffer.from(await r.arrayBuffer()).toString("base64") } });
  }
  if (!images.length) return NextResponse.json({ description: `${f.name} (no preview available)`, tags: [], ...(duration ? { durationSec: duration } : {}) });
  try {
    const out = await generate({
      model: FAST_MODEL(),
      json: true,
      temperature: 0.3,
      contents: [{ role: "user", parts: [{ text: `${PROMPT}${timed ? `\n${MOMENTS_PROMPT}` : ""}\nFile name: ${f.name}${duration ? ` (${Math.round(duration)}s long)` : ""}${frames?.length ? " (frames sampled across the video)" : ""}` }, ...images] }],
    });
    const j = JSON.parse(textOf(out));
    return NextResponse.json({
      description: String(j.description || "").slice(0, 400),
      tags: Array.isArray(j.tags) ? j.tags.slice(0, 8) : [],
      ...(timed && Array.isArray(j.moments) ? { moments: j.moments } : {}),
      ...(duration ? { durationSec: duration } : {}),
    });
  } catch (e) {
    if (e instanceof GeminiError) return NextResponse.json({ error: e.message }, { status: e.status === 429 || e.status === 503 ? 429 : 502 });
    throw e;
  }
});
