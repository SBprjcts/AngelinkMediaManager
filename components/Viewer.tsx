"use client";
import { useEffect, useState } from "react";
import type { DriveFile } from "@/lib/types";
import { bytes, duration, isGoogleDoc, isImage, isVideo, shortDate } from "@/lib/format";
import { IClose, IDownload, IExternal } from "./icons";

export default function Viewer({ file, onClose }: { file: DriveFile; onClose: () => void }) {
  const [doc, setDoc] = useState<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    if (!isGoogleDoc(file)) return;
    fetch(`/api/drive/doc/${file.id}`).then((r) => r.json()).then((j) => setDoc(j.text ?? j.error ?? "")).catch(() => setDoc("Couldn't open this doc."));
  }, [file]);
  const src = `/api/drive/file/${file.id}/content`;
  const info = [bytes(file.size), duration(file.videoMediaMetadata?.durationMillis), shortDate(file.createdTime), file.lastModifyingUser?.displayName].filter(Boolean).join(" · ");
  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={file.name}>
      <div className="viewer-bar">
        <span className="vname">{file.name}</span>
        {!isGoogleDoc(file) && <a className="icon-btn" href={`${src}?download=1`} aria-label="Download" title="Download"><IDownload size={20} /></a>}
        {file.webViewLink && <a className="icon-btn" href={file.webViewLink} target="_blank" rel="noreferrer" aria-label="Open in Google Drive" title="Open in Google Drive"><IExternal size={20} /></a>}
        <button className="icon-btn" onClick={onClose} aria-label="Close"><IClose size={22} /></button>
      </div>
      <div className="viewer-body" onClick={(e) => e.target === e.currentTarget && onClose()}>
        {isVideo(file) && <video src={src} controls autoPlay playsInline preload="metadata" />}
        {isImage(file) && <img src={src} alt={file.name} />}
        {isGoogleDoc(file) && <div className="viewer-doc">{doc ?? "Loading…"}</div>}
        {!isVideo(file) && !isImage(file) && !isGoogleDoc(file) && (
          <div className="viewer-doc" style={{ textAlign: "center" }}>
            This file can&apos;t be previewed here.<br /><br />
            <a className="btn" href={`${src}?download=1`}><IDownload size={16} />Download</a>
          </div>
        )}
      </div>
      {info && <div className="viewer-info">{info}</div>}
    </div>
  );
}
