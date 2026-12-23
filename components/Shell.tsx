"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ICalendar, IFolder, ILibrary, ILogout, ISpark } from "./icons";
import type { DriveFile } from "@/lib/types";
import { isMonthFolder } from "@/lib/format";

type User = { name: string; email: string; picture?: string };

function SideFolders() {
  const [folders, setFolders] = useState<DriveFile[] | null>(null);
  const params = useSearchParams();
  const current = params.get("folder");
  useEffect(() => {
    fetch("/api/drive/list")
      .then((r) => (r.ok ? r.json() : { files: [] }))
      .then((j) => setFolders((j.files as DriveFile[]).filter((f) => f.mimeType === "application/vnd.google-apps.folder")))
      .catch(() => setFolders([]));
  }, []);
  if (!folders) return null;
  return (
    <>
      <div className="nav-label">Folders</div>
      {folders.map((f) => (
        <Link key={f.id} href={`/library?folder=${f.id}`} aria-current={current === f.id ? "page" : undefined}>
          {isMonthFolder(f.name) ? <ICalendar size={18} /> : <IFolder size={18} />}
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</span>
        </Link>
      ))}
    </>
  );
}

export default function Shell({ user, children }: { user: User; children: React.ReactNode }) {
  const path = usePathname();
  // When a new month starts, make sure its content folder exists (runs once per visit).
  useEffect(() => {
    if (sessionStorage.getItem("amm-month-checked")) return;
    sessionStorage.setItem("amm-month-checked", "1");
    fetch("/api/drive/month", { method: "POST" }).catch(() => {});
  }, []);
  const tabs = [
    { href: "/library", label: "Library", icon: <ILibrary /> },
    { href: "/studio", label: "Studio", icon: <ISpark /> },
  ];
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          <div className="brand-mark" aria-hidden>A</div>
          <div className="brand-name">Angelink<small>Media Manager</small></div>
        </div>
        <nav className="nav" aria-label="Main">
          {tabs.map((t) => (
            <Link key={t.href} href={t.href} aria-current={path.startsWith(t.href) ? "page" : undefined}>
              {t.icon}
              {t.label}
            </Link>
          ))}
          <Suspense><SideFolders /></Suspense>
        </nav>
        <div className="side-foot">
          {user.picture ? <img className="avatar" src={user.picture} alt="" referrerPolicy="no-referrer" /> : <div className="avatar" />}
          <div className="who" title={user.email}>{user.name}</div>
          <form action="/api/auth/logout" method="post">
            <button className="icon-btn" aria-label="Sign out" title="Sign out"><ILogout size={18} /></button>
          </form>
        </div>
      </aside>
      <main className="main">
        <div className="mobile-top">
          <div className="brand">
            <div className="brand-mark" aria-hidden>A</div>
            <div className="brand-name">Angelink<small>Media Manager</small></div>
          </div>
          <form action="/api/auth/logout" method="post">
            <button className="icon-btn" aria-label="Sign out"><ILogout size={18} /></button>
          </form>
        </div>
        {children}
      </main>
      <nav className="tabbar" aria-label="Main">
        {tabs.map((t) => (
          <Link key={t.href} href={t.href} aria-current={path.startsWith(t.href) ? "page" : undefined}>
            {t.icon}
            {t.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
