import { NextRequest } from "next/server";
import { handler } from "@/lib/api";
import { catalogueSummary, readCatalogue, syncCatalogue, writeCatalogue, type Catalogue, type CatalogueItem } from "@/lib/catalogue";
import { exportDocText, getFile, driveFetch } from "@/lib/drive";
import { getAccessToken } from "@/lib/session";
import { generate, CHAT_MODEL, FAST_MODEL, textOf, GeminiError, type Content, type FunctionDecl, type Part } from "@/lib/gemini";
import { normalizePlan, planDuration, type EditPlan } from "@/lib/edit";
import { fontListForAI } from "@/lib/fonts";

// Each request does one step of the AI's work, so none runs into Vercel's time limit.
export const maxDuration = 60;

type Msg = { role: "user" | "assistant"; text: string };

const TOOLS: FunctionDecl[] = [
  {
    name: "search_media",
    description: "Search the Drive catalogue for photos, videos, audio or docs. Returns matching files with ids, folder paths, dates, lengths and descriptions. Results are newest first.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words to match against names, folders, descriptions and tags. Empty for everything." },
        kind: { type: "string", enum: ["video", "photo", "audio", "doc", "any"] },
        folder: { type: "string", description: "Only files whose folder path contains this text, e.g. 'Raw' for usable footage, or 'TikTok' for finished references." },
        limit: { type: "integer", description: "Max results (default 20)." },
      },
    },
  },
  {
    name: "look_at",
    description: "Look closely at specific photos or videos and answer a question about them (what happens when, best moments with timestamps, text on screen, etc.). Small videos are watched in full; very large raw videos are judged from their thumbnail and catalogue description.",
    parameters: {
      type: "object",
      properties: { file_ids: { type: "array", items: { type: "string" } }, question: { type: "string" } },
      required: ["file_ids", "question"],
    },
  },
  {
    name: "analyze_style",
    description: "Study finished or reference videos and return their style recipe: length, cut pace, hook, text font/colour/position/size, animations, filters/colour tone, music type, end card, structure. Use before matching a style.",
    parameters: { type: "object", properties: { file_ids: { type: "array", items: { type: "string" } } }, required: ["file_ids"] },
  },
  {
    name: "read_doc",
    description: "Read a Google Doc from the Drive as text (e.g. a captions doc, to learn the brand voice).",
    parameters: { type: "object", properties: { file_id: { type: "string" } }, required: ["file_id"] },
  },
  {
    name: "create_edit",
    description: "Create a new video edit plan. The app renders it as a preview the user can tweak and save. Call once per video when making several.",
    parameters: {
      type: "object",
      properties: {
        plan: {
          type: "object",
          description: "Edit plan JSON",
          properties: {
            title: { type: "string" },
            platform: { type: "string", enum: ["instagram", "tiktok", "other"] },
            format: { type: "string", enum: ["9:16", "1:1", "4:5", "16:9"] },
            style: { type: "string" },
            transition: { type: "string", enum: ["cut", "fade"] },
            filter: { type: "string", enum: ["none", "warm", "pink", "bright", "bw"] },
            clips: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  fileId: { type: "string" },
                  start: { type: "number", description: "Seconds into the source video (0 for photos)" },
                  end: { type: "number", description: "Seconds into the source video (for photos: how long it shows)" },
                  zoom: { type: "boolean", description: "Slow push-in" },
                },
                required: ["fileId", "start", "end"],
              },
            },
            texts: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  text: { type: "string" },
                  font: { type: "string" },
                  size: { type: "number", description: "Pixels on a 1080-wide frame, usually 50-120" },
                  color: { type: "string", description: "Hex colour" },
                  bg: { type: "string", description: "Background box hex colour, or empty for none" },
                  outline: { type: "boolean" },
                  x: { type: "number", description: "Centre across, 0-1" },
                  y: { type: "number", description: "Centre down, 0-1. Keep 0.12-0.8 on 9:16 so app buttons don't cover it" },
                  start: { type: "number", description: "Seconds on the final video" },
                  end: { type: "number" },
                  anim: { type: "string", enum: ["none", "pop", "fade", "slide"] },
                  rotate: { type: "number", description: "Degrees, optional (e.g. -8 for a tilted sticker look)" },
                  align: { type: "string", enum: ["left", "center", "right"] },
                  opacity: { type: "number", description: "0.1-1, optional" },
                  spacing: { type: "number", description: "Letter spacing as a fraction of the size, optional (0.1 = airy)" },
                  shadow: { type: "boolean", description: "Drop shadow, optional" },
                },
                required: ["text", "start", "end"],
              },
            },
            audio: {
              type: "object",
              properties: {
                original: { type: "boolean" },
                originalVolume: { type: "number" },
                musicFileId: { type: "string" },
                musicStart: { type: "number" },
                musicVolume: { type: "number" },
              },
            },
            caption: { type: "string", description: "Post caption with hashtags, in the Angelink voice" },
            use_non_raw: { type: "boolean", description: "Only true when the user explicitly asked to use clips from folders other than the raw footage folder in this request." },
          },
          required: ["title", "platform", "format", "clips"],
        },
      },
      required: ["plan"],
    },
  },
  {
    name: "update_edit",
    description: "Change an existing edit plan. Pass only the fields to change; arrays you pass (clips, texts) replace the old ones entirely, so include unchanged items too.",
    parameters: {
      type: "object",
      properties: { id: { type: "string" }, changes: { type: "object", description: "Partial edit plan (same fields as create_edit.plan)" } },
      required: ["id", "changes"],
    },
  },
];

function systemPrompt(summary: string, edits: EditPlan[], today: string) {
  return `You are the Angelink Studio assistant. Angelink Jewelry (Toronto) sells Y2K pink Italian charm bracelets (stainless steel, silver and gold, build-your-own) at angelinkjewelry.com, Instagram @angelinkjewelry.
Your only job: use the media in the team's Google Drive to plan and build new photos, videos and captions for Angelink's social media (mainly Instagram Reels/posts and TikTok).

How the Drive works (it can change, so read the folder paths below rather than assuming):
- Folder names say what they hold: e.g. "Raw Videos" = unedited footage to cut from; "Reference Videos" = finished videos to copy the style of; "Uploaded Content - <Mon YYYY>" = that month's finished, posted content, with platform subfolders; captions are kept in Google Docs with "caption" in the name.
- "Latest uploads" usually means the newest files in the newest month folder.

How you work:
- Always use real file ids from the catalogue or search_media. Never invent ids.
- Clips (videos and photos placed in an edit) come from the raw footage folder (the folder with "Raw" in its name). Every other folder is for reference (style, voice, what's already posted) or is where finished content is saved: study it, don't cut from it. The one exception: if the user explicitly asks to use clips from another folder (e.g. "remix my posted TikToks", "use the graphics"), set use_non_raw: true in that plan.
- Text: never let two text layers be on screen at the same time in the same place. Prefer one text at a time (hook, then each beat, then the call to action, each replacing the last). If two must show together, put them in different zones (e.g. y 0.2 and y 0.7). Keep each text short (max ~8 words).
- Finished and reference videos list their "on-screen text" in the catalogue: exact wording (with emojis), font key, colours, box, outline, size, position, timing and animation. When the user asks for a style like an existing video, copy those text settings exactly (same font key, colour, box, outline, size, position, animation and timing rhythm) and write new wording in the same voice, length and emoji habits: if the reference uses emojis, use real emoji characters in the same spots; if it doesn't, don't add any. If a reference has no on-screen text listed, use analyze_style on it first.
- Longer raw videos list timestamped "moments" in the catalogue: cut around those times (e.g. a moment at 0:31 → start 30.5, end 33). Use look_at to find the best moments (with timestamps) before cutting raw footage when descriptions aren't enough; use analyze_style on finished or reference videos before matching a style; read the captions docs to match the voice.
- Build videos with create_edit (one call per video). When asked for several, vary hooks, clip order, text and pacing. Typical Reels/TikToks: 7-20 s total (never over 60 s unless asked), first text hook within 0.5 s, each clip 1-4 s (max 15 s), 9:16. start/end are seconds inside the source clip and must be within its length from the catalogue. Keep text inside the safe area (y 0.12-0.8).
- Change videos with update_edit. The user may also have tweaked edits by hand; the current versions are below. Keep their manual changes unless asked otherwise.
- Write a caption for each video in its plan (hook line, 1-3 short lines, a call to action, 5-10 hashtags).
- You cannot save, upload or delete anything; the user taps Save. Don't claim you saved anything.
- Music can only come from audio files in the Drive (e.g. a Music folder). If there are none, keep the clips' own sound and say they can add a trending sound when posting.
- Be brief in chat: say what you made and why in a few lines. No long lists of ids.

Editor capabilities: clips (trim start/end, photos with optional slow zoom), text layers (font, size, colour, background box, outline, position, timing, animation none/pop/fade/slide), transitions cut/fade, filters none/warm/pink/bright/bw, original sound on/off/volume, one music track from the Drive.
Brand colours: deep pink #b3175e, pink #e24d93, soft pink #ff8fc1, blush #fbd9e8, white, black, gold #ffd700.
Fonts (use the key):
${fontListForAI()}

Today is ${today}.

CURRENT EDITS (JSON):
${edits.length ? JSON.stringify(edits.map((e) => ({ ...e, duration: Math.round(planDuration(e) * 10) / 10 }))) : "none yet"}

DRIVE CATALOGUE:
${summary}`;
}

// Gemini accepts about 20 MB of media per request, so whole videos are only sent while they fit.
async function mediaParts(items: CatalogueItem[]): Promise<Part[]> {
  const token = await getAccessToken();
  let budget = 13_000_000; // raw bytes (base64 adds a third)
  const parts: Part[] = [];
  for (const item of items) {
    const size = item.size || 0;
    const whole = (item.kind === "video" && size <= 9_000_000 && size <= budget) || (item.kind === "photo" && size <= 5_000_000 && size <= budget);
    if (whole) {
      budget -= size;
      const res = await driveFetch(`/files/${item.id}`, { query: { alt: "media" } });
      const buf = Buffer.from(await res.arrayBuffer());
      const mime = item.mimeType === "video/quicktime" ? "video/mov" : item.mimeType;
      parts.push({ text: `File ${item.id} (${item.path}/${item.name}):` }, { inlineData: { mimeType: mime, data: buf.toString("base64") } });
      continue;
    }
    const f = await getFile(item.id);
    parts.push({ text: `File ${item.id} (${item.path}/${item.name}, ${item.durationSec ?? "?"}s, judged from its thumbnail only). Catalogue description: ${item.description || "none"}` });
    if (f.thumbnailLink) {
      const r = await fetch(f.thumbnailLink.replace(/=s\d+$/, "=s768"), { headers: { Authorization: `Bearer ${token}` } });
      if (r.ok) parts.push({ inlineData: { mimeType: r.headers.get("content-type") || "image/jpeg", data: Buffer.from(await r.arrayBuffer()).toString("base64") } });
    }
  }
  return parts;
}

function search(cat: Catalogue, args: { query?: string; kind?: string; folder?: string; limit?: number }) {
  const words = (args.query || "").toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  const list = Object.values(cat.items)
    .filter((i) => !args.kind || args.kind === "any" || i.kind === args.kind)
    .filter((i) => !args.folder || i.path.toLowerCase().includes(args.folder.toLowerCase()))
    .map((i) => {
      const hay = `${i.name} ${i.path} ${i.description || ""} ${(i.tags || []).join(" ")}`.toLowerCase();
      return { i, score: words.length ? words.filter((w) => hay.includes(w)).length : 1 };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || (b.i.createdTime || "").localeCompare(a.i.createdTime || ""))
    .slice(0, Math.min(50, args.limit || 20));
  return list.map(({ i }) => ({ id: i.id, kind: i.kind, file: `${i.path}/${i.name}`, uploaded: i.createdTime?.slice(0, 10), seconds: i.durationSec, size: i.width && i.height ? `${i.width}x${i.height}` : undefined, description: i.description }));
}

function stepLabel(name: string, args: Record<string, any>, cat: Catalogue): string {
  const names = (ids: string[] = []) => ids.map((id) => cat.items[id]?.name).filter(Boolean).slice(0, 3).join(", ") || "files";
  switch (name) {
    case "search_media": return args.query ? `Searching the Drive for “${args.query}”` : args.folder ? `Looking through ${args.folder}` : "Looking through the Drive";
    case "look_at": return `Watching ${names(args.file_ids)}`;
    case "analyze_style": return `Studying the style of ${names(args.file_ids)}`;
    case "read_doc": return `Reading ${cat.items[args.file_id]?.name || "a doc"}`;
    case "create_edit": return `Building “${args.plan?.title || "a video"}”`;
    case "update_edit": return "Updating a video";
    default: return "Working";
  }
}

/**
 * Runs ONE step of the AI's work: a Gemini turn plus the tools it asked for.
 * The browser calls again with the returned state until the AI is done, so no
 * single request runs long, and progress shows after every step.
 */
export const POST = handler(async (req: NextRequest) => {
  const body = (await req.json()) as { messages: Msg[]; edits: EditPlan[]; state?: { contents: Content[]; step: number } };
  const first = !body.state;
  let cat: Catalogue;
  if (first) {
    const s = await syncCatalogue();
    cat = s.cat;
    writeCatalogue(s.cat, s.fileId).catch(() => {});
  } else {
    cat = (await readCatalogue()).cat;
  }
  const folders = cat.folders || [];
  // Clips may only come from raw footage folders (e.g. "Raw Videos"); other folders are references or finished content.
  const isRaw = (i: CatalogueItem) => /(^|\/)[^/]*raw[^/]*($|\/)/i.test(i.path);
  const hasRaw = Object.values(cat.items).some(isRaw);
  const usable = (i: CatalogueItem) => i.kind === "audio" || !hasRaw || isRaw(i);
  const known = Object.fromEntries(Object.values(cat.items).filter(usable).map((i) => [i.id, { kind: i.kind, durationSec: i.durationSec, name: i.name }]));
  const allKnown = Object.fromEntries(Object.values(cat.items).map((i) => [i.id, { kind: i.kind, durationSec: i.durationSec, name: i.name }]));
  const notRaw = (ids: string[]) => ids.filter((id) => cat.items[id] && !known[id]).map((id) => cat.items[id].name);
  const edits: EditPlan[] = (body.edits || []).map((e) => normalizePlan(e as never, allKnown));
  const contents: Content[] = body.state?.contents || body.messages.slice(-20).map((m) => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.text }] }));
  const step = body.state?.step || 0;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto", weekday: "long", year: "numeric", month: "long", day: "numeric" });

  try {
    const out = await generate({ system: systemPrompt(catalogueSummary(cat, folders), edits, today), contents, tools: TOOLS, temperature: 0.8 });
    contents.push(out);
    const calls = out.parts.filter((p): p is Extract<Part, { functionCall: unknown }> => "functionCall" in p);
    if (!calls.length || step >= 14) {
      return Response.json({ done: true, reply: textOf(out) || "Done.", edits });
    }
    const steps: string[] = [];
    const created: EditPlan[] = [];
    const updated: EditPlan[] = [];
    const responses: Part[] = [];
    for (const c of calls) {
      const { name, args = {} } = c.functionCall as { name: string; args: Record<string, any> };
      steps.push(stepLabel(name, args, cat));
      let result: Record<string, unknown>;
      try {
        if (name === "search_media") result = { results: search(cat, args) };
        else if (name === "read_doc") {
          if (!cat.items[args.file_id]) throw new Error("Unknown file id");
          result = { text: (await exportDocText(args.file_id)).slice(0, 8000) };
        } else if (name === "look_at" || name === "analyze_style") {
          const ids = ((args.file_ids || []) as string[]).filter((id) => cat.items[id]).slice(0, 4);
          if (!ids.length) throw new Error("None of those file ids are in the Drive catalogue");
          const parts = await mediaParts(ids.map((id) => cat.items[id]));
          const ask = name === "look_at"
            ? `Answer precisely, with timestamps in seconds where useful: ${args.question}`
            : `Describe the editing style of these videos as a reusable recipe: total length, number of cuts and average shot length, hook (first 1-2 s), colour tone/filter, transitions, camera moves/zooms, music type and energy, structure beat by beat, end card/call to action.
Then list EVERY on-screen text overlay added in editing (not text printed on products) as lines like:
"<exact wording, same capitals and line breaks, with each emoji copied as the real emoji character>" | font: <closest font key from the list below, judged by letter shapes> | colour #rrggbb | box #rrggbb or none | outline yes/no | size <px if 1080 wide> | position x,y (0-1) | <start>-<end>s | anim pop/fade/slide/none
Fonts:
${fontListForAI()}
Be specific and concise.`;
          const answer = await generate({ model: name === "analyze_style" ? CHAT_MODEL() : FAST_MODEL(), temperature: 0.2, contents: [{ role: "user", parts: [...parts, { text: ask }] }] });
          result = { answer: textOf(answer) };
        } else if (name === "create_edit") {
          const asked = ((args.plan?.clips || []) as { fileId: string }[]).map((c) => c.fileId);
          const plan = normalizePlan(args.plan || {}, args.plan?.use_non_raw ? allKnown : known, { layout: true });
          if (!plan.clips.length) throw new Error(notRaw(asked).length ? `Clips must come from the raw footage folder. These aren't raw: ${notRaw(asked).join(", ")}.` : "The plan has no valid clips. Use real file ids of raw videos or photos.");
          edits.push(plan);
          created.push(plan);
          result = { ok: true, id: plan.id, duration: Math.round(planDuration(plan) * 10) / 10 };
        } else if (name === "update_edit") {
          const i = edits.findIndex((e) => e.id === args.id);
          if (i < 0) throw new Error("No edit with that id");
          const merged = { ...edits[i], ...(args.changes || {}), id: edits[i].id, audio: { ...edits[i].audio, ...((args.changes || {}).audio || {}) } };
          const askedU = ((args.changes?.clips || []) as { fileId: string }[]).map((c) => c.fileId);
          const keep = new Set(edits[i].clips.map((c) => c.fileId));
          const knownU = { ...(args.changes?.use_non_raw ? allKnown : known), ...Object.fromEntries([...keep].filter((id) => allKnown[id]).map((id) => [id, allKnown[id]])) };
          edits[i] = normalizePlan(merged as never, knownU, { layout: !!args.changes?.texts || !!args.changes?.clips });
          updated.push(edits[i]);
          const skipped = notRaw(askedU.filter((id) => !keep.has(id)));
          result = { ok: true, id: edits[i].id, duration: Math.round(planDuration(edits[i]) * 10) / 10, ...(skipped.length ? { note: `Skipped non-raw clips: ${skipped.join(", ")}` } : {}) };
        } else result = { error: "Unknown tool" };
      } catch (e) {
        result = { error: (e as Error).message };
      }
      responses.push({ functionResponse: { name, response: result } });
    }
    contents.push({ role: "user", parts: responses });
    return Response.json({ done: false, steps, created, updated, edits, state: { contents, step: step + 1 } });
  } catch (e) {
    if (e instanceof GeminiError) return Response.json({ error: e.message }, { status: e.status === 429 || e.status === 503 ? e.status : 502 });
    throw e;
  }
});
