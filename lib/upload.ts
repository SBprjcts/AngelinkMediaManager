"use client";
import type { DriveFile } from "./types";

const CHUNK = 8 * 1024 * 1024; // must be a multiple of 256 KB

// Uploads a file straight from the browser to Google Drive in chunks,
// so big videos never go through the app's server.
export async function uploadToDrive(
  file: Blob,
  opts: { parentId: string; name: string; mimeType?: string; onProgress?: (fraction: number) => void },
): Promise<DriveFile> {
  const mimeType = opts.mimeType || (file as File).type || "application/octet-stream";
  const start = await fetch("/api/drive/upload-session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parentId: opts.parentId, name: opts.name, mimeType, size: file.size }),
  });
  if (!start.ok) throw new Error((await start.json().catch(() => ({}))).error || "Upload couldn't start");
  const { url } = await start.json();

  let offset = 0;
  if (file.size === 0) {
    const r = await fetch(url, { method: "PUT", body: file });
    return r.json();
  }
  while (offset < file.size) {
    const end = Math.min(offset + CHUNK, file.size);
    let attempt = 0;
    for (;;) {
      try {
        const r = await fetch(url, {
          method: "PUT",
          headers: { "Content-Range": `bytes ${offset}-${end - 1}/${file.size}` },
          body: file.slice(offset, end),
        });
        if (r.status === 200 || r.status === 201) {
          opts.onProgress?.(1);
          return r.json();
        }
        if (r.status === 308) break; // chunk accepted, send the next one
        throw new Error(`Upload failed (${r.status})`);
      } catch (e) {
        if (++attempt >= 4) throw e;
        await new Promise((res) => setTimeout(res, 1000 * attempt));
      }
    }
    offset = end;
    opts.onProgress?.(offset / file.size);
  }
  throw new Error("Upload didn't finish");
}
