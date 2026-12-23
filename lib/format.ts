import type { DriveFile } from "./types";

export const isFolder = (f: DriveFile) => f.mimeType === "application/vnd.google-apps.folder";
export const isVideo = (f: DriveFile) => f.mimeType.startsWith("video/");
export const isImage = (f: DriveFile) => f.mimeType.startsWith("image/");
export const isGoogleDoc = (f: DriveFile) => f.mimeType === "application/vnd.google-apps.document";
export const isMonthFolder = (name: string) => /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{4}\s*$/i.test(name);

export function bytes(n?: string | number) {
  const v = Number(n || 0);
  if (!v) return "";
  const u = ["B", "KB", "MB", "GB"];
  let i = 0, x = v;
  while (x >= 1024 && i < u.length - 1) { x /= 1024; i++; }
  return `${x < 10 && i ? x.toFixed(1) : Math.round(x)} ${u[i]}`;
}

export function duration(ms?: string | number) {
  const s = Math.round(Number(ms || 0) / 1000);
  if (!s) return "";
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function shortDate(iso?: string) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });
}

export function kindLabel(f: DriveFile) {
  if (isVideo(f)) return "Video";
  if (isImage(f)) return "Photo";
  if (isGoogleDoc(f)) return "Doc";
  if (f.mimeType === "application/pdf") return "PDF";
  return f.name.split(".").pop()?.toUpperCase() || "File";
}
