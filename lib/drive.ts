import "server-only";
import { getAccessToken } from "./session";
import { config } from "./config";

const API = "https://www.googleapis.com/drive/v3";
export const FOLDER = "application/vnd.google-apps.folder";

export const FILE_FIELDS =
  "id,name,mimeType,size,createdTime,modifiedTime,parents,thumbnailLink,iconLink,webViewLink,imageMediaMetadata(width,height),videoMediaMetadata(width,height,durationMillis),lastModifyingUser(displayName,emailAddress)";

export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  modifiedTime?: string;
  parents?: string[];
  thumbnailLink?: string;
  iconLink?: string;
  webViewLink?: string;
  imageMediaMetadata?: { width?: number; height?: number };
  videoMediaMetadata?: { width?: number; height?: number; durationMillis?: string };
  lastModifyingUser?: { displayName?: string; emailAddress?: string };
};

export class DriveError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function driveFetch(path: string, init: RequestInit & { query?: Record<string, string> } = {}) {
  const token = await getAccessToken();
  const url = new URL(path.startsWith("http") ? path : API + path);
  url.searchParams.set("supportsAllDrives", "true");
  for (const [k, v] of Object.entries(init.query || {})) url.searchParams.set(k, v);
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) },
    cache: "no-store",
  });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      msg = (await res.clone().json()).error?.message || msg;
    } catch {}
    throw new DriveError(msg, res.status);
  }
  return res;
}

const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export async function listFolder(folderId: string): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  let pageToken = "";
  do {
    const res = await driveFetch("/files", {
      query: {
        q: `'${q(folderId)}' in parents and trashed = false`,
        fields: `nextPageToken,files(${FILE_FIELDS})`,
        orderBy: "folder,name_natural",
        pageSize: "1000",
        includeItemsFromAllDrives: "true",
        ...(pageToken ? { pageToken } : {}),
      },
    });
    const j = await res.json();
    out.push(...j.files);
    pageToken = j.nextPageToken || "";
  } while (pageToken);
  return out;
}

export async function getFile(id: string): Promise<DriveFile> {
  const res = await driveFetch(`/files/${encodeURIComponent(id)}`, { query: { fields: FILE_FIELDS } });
  return res.json();
}

// True when the file sits inside the app's root folder (or is the root itself).
// Remembers which files and folders are inside the root, so streaming a video (many small
// range requests) doesn't re-check the folder chain with Google every time.
const insideCache = new Map<string, { ok: boolean; at: number }>();
const TTL = 10 * 60 * 1000;
export async function isInsideRoot(id: string): Promise<boolean> {
  const root = config.driveRootId();
  const hit = insideCache.get(id);
  if (hit && Date.now() - hit.at < TTL) return hit.ok;
  const seen: string[] = [];
  let cur = id;
  let result = false;
  for (let i = 0; i < 25; i++) {
    if (cur === root) { result = true; break; }
    const c = insideCache.get(cur);
    if (c && Date.now() - c.at < TTL) { result = c.ok; break; }
    seen.push(cur);
    const f = await getFile(cur);
    if (!f.parents?.length) break;
    cur = f.parents[0];
  }
  for (const s of seen) insideCache.set(s, { ok: result, at: Date.now() });
  return result;
}

export async function assertInsideRoot(id: string) {
  if (!(await isInsideRoot(id))) throw new DriveError("That file is outside Angelink Socials", 403);
}

// Breadcrumb trail from the root folder down to this folder.
export async function pathTo(id: string): Promise<{ id: string; name: string }[]> {
  const root = config.driveRootId();
  const trail: { id: string; name: string }[] = [];
  let cur = id;
  for (let i = 0; i < 25; i++) {
    const f = await getFile(cur);
    trail.unshift({ id: f.id, name: f.name });
    if (cur === root || !f.parents?.length) break;
    cur = f.parents[0];
  }
  return trail;
}

// Every file under the root folder (used for search, smart views and the catalogue).
export async function listAll(extraQuery = ""): Promise<DriveFile[]> {
  const root = config.driveRootId();
  const all: DriveFile[] = [];
  const queue = [root];
  while (queue.length) {
    const batch = queue.splice(0, 20);
    const parentQ = batch.map((id) => `'${q(id)}' in parents`).join(" or ");
    let pageToken = "";
    do {
      const res = await driveFetch("/files", {
        query: {
          q: `(${parentQ}) and trashed = false`,
          fields: `nextPageToken,files(${FILE_FIELDS})`,
          pageSize: "1000",
          includeItemsFromAllDrives: "true",
          ...(pageToken ? { pageToken } : {}),
        },
      });
      const j = await res.json();
      for (const f of j.files as DriveFile[]) {
        if (f.mimeType === FOLDER) queue.push(f.id);
        all.push(f);
      }
      pageToken = j.nextPageToken || "";
    } while (pageToken);
  }
  void extraQuery;
  return all;
}

export async function createFolder(parentId: string, name: string): Promise<DriveFile> {
  const res = await driveFetch("/files", {
    method: "POST",
    query: { fields: FILE_FIELDS },
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, mimeType: FOLDER, parents: [parentId] }),
  });
  return res.json();
}

export async function updateFile(
  id: string,
  body: { name?: string; trashed?: boolean },
  move?: { addParents?: string; removeParents?: string },
): Promise<DriveFile> {
  const res = await driveFetch(`/files/${encodeURIComponent(id)}`, {
    method: "PATCH",
    query: { fields: FILE_FIELDS, ...(move?.addParents ? move : {}) } as Record<string, string>,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

// Opens a resumable upload; the browser then sends the bytes straight to Google.
export async function startUpload(opts: {
  parentId: string;
  name: string;
  mimeType: string;
  size: number;
  origin: string;
  appProperties?: Record<string, string>;
}): Promise<string> {
  const token = await getAccessToken();
  const res = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=" +
      encodeURIComponent(FILE_FIELDS),
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": opts.mimeType || "application/octet-stream",
        "X-Upload-Content-Length": String(opts.size),
        Origin: opts.origin,
      },
      body: JSON.stringify({ name: opts.name, parents: [opts.parentId], appProperties: opts.appProperties }),
    },
  );
  if (!res.ok) throw new DriveError(`Could not start upload (${res.status})`, res.status);
  const loc = res.headers.get("Location");
  if (!loc) throw new DriveError("Upload URL missing", 500);
  return loc;
}

export async function exportDocText(id: string): Promise<string> {
  const res = await driveFetch(`/files/${encodeURIComponent(id)}/export`, { query: { mimeType: "text/plain" } });
  return res.text();
}

// Appends text to the end of a Google Doc.
export async function appendToDoc(id: string, text: string) {
  const token = await getAccessToken();
  const doc = await (
    await fetch(`https://docs.googleapis.com/v1/documents/${id}?fields=body(content(endIndex))`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  ).json();
  const content = doc.body?.content || [];
  const end = Math.max(1, (content[content.length - 1]?.endIndex || 2) - 1);
  const res = await fetch(`https://docs.googleapis.com/v1/documents/${id}:batchUpdate`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ requests: [{ insertText: { location: { index: end }, text: "\n\n" + text } }] }),
  });
  if (!res.ok) throw new DriveError(`Could not update the captions doc (${res.status})`, res.status);
}

export async function createDoc(parentId: string, name: string, text: string): Promise<DriveFile> {
  const token = await getAccessToken();
  const boundary = "amm" + Math.random().toString(36).slice(2);
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    JSON.stringify({ name, parents: [parentId], mimeType: "application/vnd.google-apps.document" }) +
    `\r\n--${boundary}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${text}\r\n--${boundary}--`;
  const res = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=" +
      encodeURIComponent(FILE_FIELDS),
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    },
  );
  if (!res.ok) throw new DriveError(`Could not create the captions doc (${res.status})`, res.status);
  return res.json();
}
