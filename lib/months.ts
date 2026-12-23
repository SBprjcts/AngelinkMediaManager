import "server-only";
import { config } from "./config";
import { listFolder, createFolder, FOLDER, type DriveFile } from "./drive";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// Matches names that end with a month and year, such as "Uploaded Content - Dec 2026".
const MONTH_RE = /^(.*?)(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{4})\s*$/i;

export type MonthFolder = { folder: DriveFile; prefix: string; year: number; month: number };

export function parseMonthFolder(f: DriveFile): MonthFolder | null {
  if (f.mimeType !== FOLDER) return null;
  const m = f.name.match(MONTH_RE);
  if (!m) return null;
  const month = MONTHS.findIndex((x) => x.toLowerCase() === m[2].slice(0, 3).toLowerCase());
  return { folder: f, prefix: m[1], year: Number(m[3]), month };
}

export function monthLabel(d = new Date(), timeZone = "America/Toronto") {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, month: "short", year: "numeric" }).formatToParts(d);
  return {
    mon: parts.find((p) => p.type === "month")!.value,
    year: Number(parts.find((p) => p.type === "year")!.value),
  };
}

/**
 * Makes sure this month's content folder exists. It follows whatever naming
 * pattern the latest month folder uses (for example "Uploaded Content - Dec 2026")
 * and copies that folder's subfolders (for example Instagram and TikTok).
 * Returns the current month's folder, or null when the Drive has no month folders yet.
 */
export async function ensureCurrentMonth(): Promise<{ folder: DriveFile; created: boolean } | null> {
  const root = config.driveRootId();
  const top = await listFolder(root);
  const months = top.map(parseMonthFolder).filter((x): x is MonthFolder => !!x);
  if (!months.length) return null;
  const { mon, year } = monthLabel();
  const monthIdx = MONTHS.indexOf(mon);
  const current = months.find((m) => m.year === year && m.month === monthIdx);
  if (current) return { folder: current.folder, created: false };

  const latest = [...months].sort((a, b) => b.year - a.year || b.month - a.month)[0];
  const created = await createFolder(root, `${latest.prefix}${mon} ${year}`);
  const subfolders = (await listFolder(latest.folder.id)).filter((f) => f.mimeType === FOLDER);
  for (const s of subfolders) await createFolder(created.id, s.name);
  return { folder: created, created: true };
}
