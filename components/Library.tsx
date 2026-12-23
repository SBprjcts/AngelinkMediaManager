"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DriveFile } from "@/lib/types";
import { bytes, duration, isFolder, isImage, isMonthFolder, isVideo, isGoogleDoc, kindLabel, shortDate } from "@/lib/format";
import { uploadToDrive } from "@/lib/upload";
import Viewer from "./Viewer";
import { ICalendar, IChevron, IDoc, IDots, IFile, IFolder, IImage, IPlay, IPlus, IRefresh, ISearch, IUpload, IVideo } from "./icons";

type Crumb = { id: string; name: string };
type View = "folder" | "recent" | "videos" | "photos" | "docs" | "search";
type Up = { id: string; name: string; progress: number; error?: string };

const VIEWS: { key: View; label: string }[] = [
  { key: "folder", label: "Folders" },
  { key: "recent", label: "Recent" },
  { key: "videos", label: "Videos" },
  { key: "photos", label: "Photos" },
  { key: "docs", label: "Docs" },
];

export default function Library() {
  const router = useRouter();
  const params = useSearchParams();
  const folderParam = params.get("folder") || "";
  const view = (params.get("view") as View) || "folder";
  const q = params.get("q") || "";

  const [files, setFiles] = useState<DriveFile[] | null>(null);
  const [path, setPath] = useState<Crumb[]>([]);
  const [folderId, setFolderId] = useState<string>("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState<DriveFile | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | { kind: "folder" } | { kind: "rename"; file: DriveFile } | { kind: "delete"; file: DriveFile }>(null);
  const [uploads, setUploads] = useState<Up[]>([]);
  const [toast, setToast] = useState("");
  const [dragging, setDragging] = useState(false);
  const [search, setSearch] = useState(q);
  const fileInput = useRef<HTMLInputElement>(null);

  const say = (m: string) => { setToast(m); setTimeout(() => setToast(""), 2600); };

  const load = useCallback(async () => {
    setError("");
    setFiles(null);
    try {
      const url = view === "folder"
        ? `/api/drive/list${folderParam ? `?folder=${encodeURIComponent(folderParam)}` : ""}`
        : `/api/drive/search?view=${view}${view === "search" ? `&q=${encodeURIComponent(q)}` : ""}`;
      const r = await fetch(url);
      if (r.status === 401) { window.location.href = "/login"; return; }
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Couldn't load the Drive");
      setFiles(j.files);
      if (view === "folder") { setPath(j.path); setFolderId(j.folder); }
    } catch (e) {
      setError((e as Error).message);
      setFiles([]);
    }
  }, [view, folderParam, q]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setSearch(q); }, [q]);

  const go = (next: Record<string, string>) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) if (v) sp.set(k, v);
    router.push(`/library${sp.toString() ? `?${sp}` : ""}`);
  };

  const startUploads = async (list: FileList | File[]) => {
    const target = folderId;
    if (!target || view !== "folder") { say("Open a folder first, then upload"); return; }
    const items = Array.from(list);
    const ups = items.map((f) => ({ id: Math.random().toString(36).slice(2), name: f.name, progress: 0 }));
    setUploads((u) => [...u, ...ups]);
    await Promise.all(items.map(async (f, i) => {
      const id = ups[i].id;
      try {
        await uploadToDrive(f, { parentId: target, name: f.name, onProgress: (p) => setUploads((u) => u.map((x) => (x.id === id ? { ...x, progress: p } : x))) });
        setUploads((u) => u.map((x) => (x.id === id ? { ...x, progress: 1 } : x)));
      } catch (e) {
        setUploads((u) => u.map((x) => (x.id === id ? { ...x, error: (e as Error).message } : x)));
      }
    }));
    load();
    setTimeout(() => setUploads((u) => u.filter((x) => x.error || x.progress < 1)), 3000);
  };

  const act = async (url: string, init: RequestInit, ok: string) => {
    const r = await fetch(url, init);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { say(j.error || "That didn't work"); return false; }
    say(ok);
    load();
    return true;
  };

  const folders = (files || []).filter(isFolder);
  const media = (files || []).filter((f) => !isFolder(f));
  const title = view === "folder" ? path[path.length - 1]?.name || "Library" : view === "search" ? `Results for “${q}”` : VIEWS.find((v) => v.key === view)?.label;

  return (
    <div
      onDragOver={(e) => { if (view === "folder" && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) startUploads(e.dataTransfer.files); }}
    >
      {view === "folder" && path.length > 1 && (
        <nav className="crumbs" aria-label="Folder path">
          {path.map((c, i) => (
            <span key={c.id} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              {i > 0 && <IChevron size={14} />}
              {i < path.length - 1 ? <Link href={i === 0 ? "/library" : `/library?folder=${c.id}`}>{c.name}</Link> : <span>{c.name}</span>}
            </span>
          ))}
        </nav>
      )}

      <div className="lib-head">
        <h1>{title}</h1>
        <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); if (search.trim()) go({ view: "search", q: search.trim() }); }}>
          <ISearch size={18} />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search the Drive" aria-label="Search the Drive" />
        </form>
        <button className="icon-btn" onClick={load} aria-label="Refresh" title="Refresh"><IRefresh size={18} /></button>
        {view === "folder" && (
          <>
            <button className="btn ghost small" onClick={() => setDialog({ kind: "folder" })}><IPlus size={16} />Folder</button>
            <button className="btn small" onClick={() => fileInput.current?.click()}><IUpload size={16} />Upload</button>
            <input ref={fileInput} type="file" multiple hidden accept="image/*,video/*,audio/*,.pdf,.txt,.doc,.docx" onChange={(e) => { if (e.target.files?.length) startUploads(e.target.files); e.target.value = ""; }} />
          </>
        )}
      </div>

      <div className="views" role="toolbar" aria-label="Views">
        {VIEWS.map((v) => (
          <button key={v.key} className="chip" aria-pressed={view === v.key} onClick={() => go(v.key === "folder" ? {} : { view: v.key })}>{v.label}</button>
        ))}
      </div>

      {error && <div className="empty"><h2>Couldn&apos;t load this</h2><p>{error}</p><button className="btn" onClick={load}>Try again</button></div>}

      {!files && !error && (
        <div className="grid">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="skeleton" style={{ aspectRatio: "1 / 1.2" }} />)}</div>
      )}

      {files && !error && (
        <>
          {folders.length > 0 && (
            <>
              <div className="section-title">Folders</div>
              <div className="folders">
                {folders.map((f) => (
                  <div key={f.id} style={{ position: "relative" }}>
                    <Link href={`/library?folder=${f.id}`} className={`folder${isMonthFolder(f.name) ? " month" : ""}`}>
                      <span className="fi">{isMonthFolder(f.name) ? <ICalendar size={18} /> : <IFolder size={18} />}</span>
                      <span className="fname">{f.name}</span>
                    </Link>
                    <TileMenu id={f.id} menu={menu} setMenu={setMenu} top={9}
                      onRename={() => setDialog({ kind: "rename", file: f })} onDelete={() => setDialog({ kind: "delete", file: f })} />
                  </div>
                ))}
              </div>
            </>
          )}

          {media.length > 0 && (
            <>
              {folders.length > 0 && <div className="section-title">Files</div>}
              <div className="grid">
                {media.map((f) => (
                  <div key={f.id} style={{ position: "relative" }}>
                    <button className="tile" style={{ width: "100%" }} onClick={() => setOpen(f)}>
                      <div className="thumb">
                        {f.thumbnailLink ? <img src={`/api/drive/file/${f.id}/thumb?s=400`} alt="" loading="lazy" /> : <FileIcon f={f} />}
                        {isVideo(f) && <span className="badge"><IPlay size={12} />{duration(f.videoMediaMetadata?.durationMillis) || "Video"}</span>}
                      </div>
                      <div className="tile-meta">
                        <div className="tile-name" title={f.name}>{f.name}</div>
                        <div className="tile-sub">{[kindLabel(f), bytes(f.size), shortDate(f.createdTime)].filter(Boolean).join(" · ")}</div>
                      </div>
                    </button>
                    <TileMenu id={f.id} menu={menu} setMenu={setMenu}
                      onRename={() => setDialog({ kind: "rename", file: f })} onDelete={() => setDialog({ kind: "delete", file: f })} />
                  </div>
                ))}
              </div>
            </>
          )}

          {!folders.length && !media.length && (
            <div className="empty">
              <h2>{view === "folder" ? "This folder is empty" : "Nothing here yet"}</h2>
              <p>{view === "folder" ? "Drop photos or videos here, or tap Upload." : "Try another view or search."}</p>
              {view === "folder" && <button className="btn" onClick={() => fileInput.current?.click()}><IUpload size={16} />Upload</button>}
            </div>
          )}
        </>
      )}

      {open && <Viewer file={open} onClose={() => setOpen(null)} />}

      {dialog?.kind === "folder" && (
        <PromptDialog title="New folder" label="Folder name" confirm="Create" onClose={() => setDialog(null)}
          onSubmit={async (name) => (await act("/api/drive/folder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ parentId: folderId, name }) }, "Folder created")) && setDialog(null)} />
      )}
      {dialog?.kind === "rename" && (
        <PromptDialog title="Rename" label="New name" initial={dialog.file.name} confirm="Rename" onClose={() => setDialog(null)}
          onSubmit={async (name) => (await act(`/api/drive/file/${dialog.file.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) }, "Renamed")) && setDialog(null)} />
      )}
      {dialog?.kind === "delete" && (
        <div className="dialog-back" onClick={() => setDialog(null)}>
          <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="del-title" onClick={(e) => e.stopPropagation()}>
            <h2 id="del-title">Move to trash?</h2>
            <p>“{dialog.file.name}” goes to the Google Drive trash. You can restore it from Drive for 30 days.</p>
            <div className="row">
              <button className="btn ghost" onClick={() => setDialog(null)}>Cancel</button>
              <button className="btn danger" onClick={async () => { if (await act(`/api/drive/file/${dialog.file.id}`, { method: "DELETE" }, "Moved to trash")) setDialog(null); }}>Move to trash</button>
            </div>
          </div>
        </div>
      )}

      {uploads.length > 0 && (
        <div className="uploads" aria-live="polite">
          <strong>Uploading to Drive</strong>
          {uploads.map((u) => (
            <div key={u.id} className="up-row">
              <div className="n"><span>{u.name}</span><span>{u.error ? "Failed" : u.progress >= 1 ? "Done" : `${Math.round(u.progress * 100)}%`}</span></div>
              {u.error ? <div style={{ color: "var(--danger)" }}>{u.error}</div> : <div className="bar"><i style={{ width: `${u.progress * 100}%` }} /></div>}
            </div>
          ))}
        </div>
      )}
      {dragging && <div className="drop-hint">Drop to upload here</div>}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

function FileIcon({ f }: { f: DriveFile }) {
  if (isVideo(f)) return <IVideo size={36} />;
  if (isImage(f)) return <IImage size={36} />;
  if (isGoogleDoc(f)) return <IDoc size={36} />;
  return <IFile size={36} />;
}

function TileMenu({ id, menu, setMenu, onRename, onDelete, top = 6 }: { id: string; menu: string | null; setMenu: (v: string | null) => void; onRename: () => void; onDelete: () => void; top?: number }) {
  const isOpen = menu === id;
  useEffect(() => {
    if (!isOpen) return;
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [isOpen, setMenu]);
  return (
    <div className="menu" style={{ top }}>
      <button className="dot-btn" aria-label="More actions" aria-expanded={isOpen} onClick={(e) => { e.stopPropagation(); setMenu(isOpen ? null : id); }}><IDots size={18} /></button>
      {isOpen && (
        <div className="menu-pop" role="menu">
          <button role="menuitem" onClick={onRename}>Rename</button>
          <button role="menuitem" className="del" onClick={onDelete}>Move to trash</button>
        </div>
      )}
    </div>
  );
}

function PromptDialog({ title, label, initial = "", confirm, onSubmit, onClose }: { title: string; label: string; initial?: string; confirm: string; onSubmit: (v: string) => void; onClose: () => void }) {
  const [v, setV] = useState(initial);
  return (
    <div className="dialog-back" onClick={onClose}>
      <form className="dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); if (v.trim()) onSubmit(v.trim()); }}>
        <h2>{title}</h2>
        <input autoFocus value={v} onChange={(e) => setV(e.target.value)} aria-label={label} placeholder={label} />
        <div className="row">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={!v.trim()}>{confirm}</button>
        </div>
      </form>
    </div>
  );
}
