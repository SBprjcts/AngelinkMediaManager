"use client";
import { useEffect, useRef, useState } from "react";
import type { EditPlan } from "@/lib/edit";
import { planDuration } from "@/lib/edit";
import { sampleFrames } from "@/lib/render";
import Editor from "./Editor";
import { ISpark, IVideo, IClose, IRefresh } from "../icons";

type Msg = { role: "user" | "assistant"; text: string; edits?: string[]; error?: boolean };
type CatStatus = { total: number; described: number; pending: { id: string; kind: string; name: string }[] } | null;

const STORE = "amm-studio-v1";
const SUGGESTIONS = [
  "Make 3 TikToks from my newest raw videos in the style of my latest uploads",
  "Write 5 Reel hook ideas for the Buy 10 charms promo",
  "Make a 10-second Instagram Reel showing gold charms",
  "What raw footage haven't we used yet?",
];

export default function Studio() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [edits, setEdits] = useState<EditPlan[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [cat, setCat] = useState<CatStatus>(null);
  const [learning, setLearning] = useState<{ done: number; total: number; note?: string } | null>(null);
  const [mobileTab, setMobileTab] = useState<"chat" | "edit">("chat");
  const endRef = useRef<HTMLDivElement>(null);
  const loaded = useRef(false);

  // Keep the conversation and edits on this device between visits.
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(STORE) || "null");
      if (s) { setMessages(s.messages || []); setEdits(s.edits || []); }
    } catch {}
    loaded.current = true;
    refreshCatalogue();
  }, []);
  useEffect(() => {
    if (!loaded.current) return;
    try { localStorage.setItem(STORE, JSON.stringify({ messages: messages.slice(-60), edits: edits.slice(-30) })); } catch {}
  }, [messages, edits]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, busy]);

  async function refreshCatalogue() {
    try {
      const r = await fetch("/api/catalogue");
      if (r.ok) setCat(await r.json());
    } catch {}
  }

  // Describes new files with Gemini so the chat knows what's in them.
  async function learn() {
    if (!cat?.pending.length || learning) return;
    const list = cat.pending;
    let updates: Record<string, { description: string; tags: string[] }> = {};
    const flush = async () => {
      if (!Object.keys(updates).length) return;
      await fetch("/api/catalogue", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ updates }) });
      updates = {};
    };
    setLearning({ done: 0, total: list.length });
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      let frames: string[] | undefined;
      if (item.kind === "video") {
        try { frames = await sampleFrames(item.id, 4); } catch { frames = undefined; }
      }
      for (let attempt = 0; attempt < 4; attempt++) {
        const r = await fetch("/api/catalogue/describe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileId: item.id, frames }) });
        if (r.ok) { updates[item.id] = await r.json(); break; }
        if (r.status === 429) { setLearning({ done: i, total: list.length, note: "Waiting for Gemini's free limit…" }); await new Promise((res) => setTimeout(res, 20000)); continue; }
        const j = await r.json().catch(() => ({}));
        setLearning({ done: i, total: list.length, note: j.error || "Couldn't describe a file" });
        if (r.status === 400) { await flush(); setTimeout(() => setLearning(null), 6000); return; }
        break;
      }
      setLearning({ done: i + 1, total: list.length });
      if (Object.keys(updates).length >= 5) await flush();
    }
    await flush();
    setLearning(null);
    refreshCatalogue();
  }

  async function send(text: string) {
    if (!text.trim() || busy) return;
    const next: Msg[] = [...messages, { role: "user", text: text.trim() }];
    setMessages(next);
    setInput("");
    setBusy(true);
    try {
      const r = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next.filter((m) => !m.error).map(({ role, text }) => ({ role, text })), edits }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) { window.location.href = "/login"; return; }
      if (!r.ok) throw new Error(j.error || "The AI didn't answer. Try again.");
      setEdits(j.edits);
      setMessages((m) => [...m, { role: "assistant", text: j.reply, edits: j.changed }]);
      if (j.changed?.length === 1) { setOpenId(j.changed[0]); }
    } catch (e) {
      setMessages((m) => [...m, { role: "assistant", text: (e as Error).message, error: true }]);
    } finally {
      setBusy(false);
    }
  }

  const open = edits.find((e) => e.id === openId) || null;
  const updateEdit = (p: EditPlan) => setEdits((list) => list.map((e) => (e.id === p.id ? p : e)));

  return (
    <div className="studio">
      <div className="studio-tabs">
        <button className="chip" aria-pressed={mobileTab === "chat"} onClick={() => setMobileTab("chat")}>Chat</button>
        <button className="chip" aria-pressed={mobileTab === "edit"} onClick={() => setMobileTab("edit")} disabled={!open}>Editor</button>
      </div>

      <section className={`chat-pane${mobileTab === "chat" ? " show" : ""}`} aria-label="AI chat">
        <div className="chat-head">
          <h1>Studio</h1>
          {cat && (
            <div className="cat-status">
              {learning ? (
                <span>Learning your files… {learning.done}/{learning.total}{learning.note ? ` · ${learning.note}` : ""}</span>
              ) : cat.pending.length ? (
                <button className="btn small ghost" onClick={learn}><ISpark size={15} />Teach the AI {cat.pending.length} new file{cat.pending.length === 1 ? "" : "s"}</button>
              ) : (
                <span>The AI knows all {cat.total} photos and videos</span>
              )}
              <button className="icon-btn" onClick={refreshCatalogue} aria-label="Check the Drive for new files" title="Check the Drive for new files"><IRefresh size={16} /></button>
            </div>
          )}
          {messages.length > 0 && (
            <button className="btn small ghost" onClick={() => { if (confirm("Clear this conversation? Your edits stay.")) setMessages([]); }}>New chat</button>
          )}
        </div>

        <div className="chat-log">
          {!messages.length && (
            <div className="chat-empty">
              <ISpark size={28} />
              <p>Ask for videos, edits, captions or ideas. The AI uses what&apos;s in your Drive.</p>
              <div className="suggest">
                {SUGGESTIONS.map((s) => <button key={s} className="chip" onClick={() => send(s)}>{s}</button>)}
              </div>
            </div>
          )}
          {messages.map((m, i) => (
            <div key={i} className={`msg ${m.role}${m.error ? " err" : ""}`}>
              <div className="bubble">{m.text}</div>
              {m.edits?.length ? (
                <div className="edit-cards">
                  {m.edits.map((id) => {
                    const e = edits.find((x) => x.id === id);
                    if (!e) return null;
                    return <EditCard key={id} e={e} active={openId === id} onOpen={() => { setOpenId(id); setMobileTab("edit"); }} />;
                  })}
                </div>
              ) : null}
            </div>
          ))}
          {busy && <div className="msg assistant"><div className="bubble typing"><span /><span /><span /></div></div>}
          <div ref={endRef} />
        </div>

        <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(input); } }}
            placeholder="e.g. Use my 2 newest raw videos and make 5 TikToks in the style of my latest uploads"
            rows={2}
            aria-label="Message the AI"
          />
          <button className="btn" disabled={busy || !input.trim()}>Send</button>
        </form>
      </section>

      <section className={`edit-pane${mobileTab === "edit" ? " show" : ""}`} aria-label="Editor">
        {open ? (
          <>
            <div className="edit-switch">
              <select value={open.id} onChange={(e) => setOpenId(e.target.value)} aria-label="Choose an edit">
                {edits.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
              </select>
              <button className="icon-btn" aria-label="Remove this edit" title="Remove this edit" onClick={() => { if (confirm(`Remove “${open.title}” from Studio? Nothing in the Drive changes.`)) { setEdits((l) => l.filter((x) => x.id !== open.id)); setOpenId(null); setMobileTab("chat"); } }}><IClose size={18} /></button>
            </div>
            <Editor key={open.id} plan={open} onChange={updateEdit} />
          </>
        ) : (
          <div className="edit-empty">
            <IVideo size={30} />
            <p>{edits.length ? "Pick an edit to preview and tweak it." : "Videos the AI makes show up here, ready to preview, tweak and save."}</p>
            {edits.length > 0 && <div className="edit-cards">{edits.map((e) => <EditCard key={e.id} e={e} onOpen={() => { setOpenId(e.id); setMobileTab("edit"); }} />)}</div>}
          </div>
        )}
      </section>
    </div>
  );
}

function EditCard({ e, onOpen, active }: { e: EditPlan; onOpen: () => void; active?: boolean }) {
  const first = e.clips[0];
  return (
    <button className={`edit-card${active ? " on" : ""}`} onClick={onOpen}>
      <span className="ec-thumb">{first && <img src={`/api/drive/file/${first.fileId}/thumb?s=240`} alt="" loading="lazy" />}</span>
      <span className="ec-meta">
        <strong>{e.title}</strong>
        <small>{e.platform === "tiktok" ? "TikTok" : e.platform === "instagram" ? "Instagram" : "Video"} · {e.format} · {Math.round(planDuration(e))}s · {e.clips.length} clips</small>
      </span>
    </button>
  );
}
