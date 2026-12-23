import "server-only";
import { config } from "./config";

// Thin wrapper around the Gemini REST API (generateContent with function calling).
export const CHAT_MODEL = () => process.env.GEMINI_MODEL || "gemini-3.8-flash";
export const FAST_MODEL = () => process.env.GEMINI_FAST_MODEL || "gemini-3.5-flash-lite";
// Tried in order when a model is overloaded (503) or rate-limited (429).
const BACKUPS = () => (process.env.GEMINI_BACKUP_MODELS || "gemini-3.6-flash,gemini-3.5-flash-lite").split(",").map((s) => s.trim()).filter(Boolean);

export type Part =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } }
  | { functionCall: { name: string; args: Record<string, unknown> }; thoughtSignature?: string }
  | { functionResponse: { name: string; response: Record<string, unknown> } };
export type Content = { role: "user" | "model"; parts: Part[] };
export type FunctionDecl = { name: string; description: string; parameters?: Record<string, unknown> };

export class GeminiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function generate(opts: {
  model?: string;
  system?: string;
  contents: Content[];
  tools?: FunctionDecl[];
  json?: boolean;
  temperature?: number;
}): Promise<Content> {
  const first = opts.model || CHAT_MODEL();
  const models = [first, ...BACKUPS().filter((m) => m !== first)];
  let last: GeminiError | null = null;
  for (const model of models) {
    try {
      return await generateWith(model, opts);
    } catch (e) {
      if (!(e instanceof GeminiError)) throw e;
      last = e;
      // Overloaded, rate-limited or unknown model: try the next one. Anything else is a real error.
      if (![429, 503, 404, 500].includes(e.status)) throw e;
    }
  }
  throw last!;
}

async function generateWith(model: string, opts: { system?: string; contents: Content[]; tools?: FunctionDecl[]; json?: boolean; temperature?: number }): Promise<Content> {
  const key = config.geminiApiKey();
  if (!key) throw new GeminiError("The Gemini API key isn't set yet. Add GEMINI_API_KEY in Vercel.", 400);
  const body: Record<string, unknown> = {
    contents: opts.contents,
    generationConfig: {
      temperature: opts.temperature ?? 0.8,
      ...(opts.json ? { responseMimeType: "application/json" } : {}),
    },
  };
  if (opts.system) body.systemInstruction = { parts: [{ text: opts.system }] };
  if (opts.tools?.length) body.tools = [{ functionDeclarations: opts.tools }];

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify(body),
  });
  if (res.ok) {
    const j = await res.json();
    const c = j.candidates?.[0]?.content as Content | undefined;
    if (!c?.parts?.length) {
      const reason = j.candidates?.[0]?.finishReason || j.promptFeedback?.blockReason || "empty reply";
      throw new GeminiError(`Gemini returned no answer (${reason}). Try rephrasing.`, 502);
    }
    return { role: "model", parts: c.parts };
  }
  let msg = `Gemini error ${res.status}`;
  try { msg = (await res.json()).error?.message || msg; } catch {}
  if (res.status === 429) msg = "Gemini's free limit was reached for the moment.";
  if (res.status === 503) msg = "Gemini is busy right now.";
  throw new GeminiError(msg, res.status);
}

export const textOf = (c: Content) =>
  c.parts.map((p) => ("text" in p ? p.text : "")).join("").trim();
