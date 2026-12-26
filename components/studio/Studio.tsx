"use client";
import { useEffect, useRef, useState } from "react";
import type { EditPlan } from "@/lib/edit";
import { planDuration } from "@/lib/edit";
import { sampleFrames } from "@/lib/render";
import Editor from "./Editor";
import { ISpark, IVideo, IClose, IRefresh, ITrash, IList } from "../icons";

type Msg = { role: "user" | "assistant"; text: string; edits?: string[]; error?: boolean };
type CatStatus = { total: number; described: number; pending: { id: string; kind: string; name: string; raw?: boolean }[] } | null;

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
  const [openId, setOpenIdRaw] = useState<string | null>(null);
  // The edit being worked on is a draft: changes are kept here until saved (or saved straight away with Auto-save).
  const [draft, setDraft] = useState<EditPlan | null>(null);
  const [autoSave, setAutoSave] = useState(false);
  const [leaving, setLeaving] = useState<null | (() => void)>(null);
  // In-app "Are you sure?" box (the browser's own pop-up can be blocked or easy to miss).
  const [ask, setAsk] = useState<null | { title: string; body: string; yes: string; onYes: () => void }>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ steps: string[]; made: string[]; started: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [cat, setCat] = useState<CatStatus>(null);
  const [learning, setLearning] = useState<{ done: number; total: number; note?: string } | null>(null);
  const [mobileTab, setMobileTab] = useState<"chat" | "edit">("chat");
  const [chatHidden, setChatHidden] = useState(false); // computer: give the editor the whole width
  // Opening an edit on a smaller computer screen tucks the chat away so the editor has room.
  const openEdit = (id: string) => {
    if (id !== openId && dirtyRef.current) { setLeaving(() => () => openEdit(id)); return; }
    setOpenId(id);
    setMobileTab("edit");
    if (window.innerWidth > 860 && window.innerWidth < 1500) setChatHidden(true);
  };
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
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, busy, progress]);
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [busy]);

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
    let updates: Record<string, { description: string; tags: string[]; moments?: { t: number; d: string }[]; durationSec?: number; texts?: unknown; textRead?: boolean }> = {};
    const flush = async () => {
      if (!Object.keys(updates).length) return;
      await fetch("/api/catalogue", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ updates }) });
      updates = {};
    };
    setLearning({ done: 0, total: list.length });
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      let sample: { frames?: string[]; times?: number[]; duration?: number } = {};
      if (item.kind === "video") {
        try { sample = await sampleFrames(item.id, { sharp: item.raw === false }); } catch { sample = {}; }
      }
      const readText = item.raw === false;
      for (let attempt = 0; attempt < 4; attempt++) {
        const r = await fetch("/api/catalogue/describe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileId: item.id, ...sample, readText }) });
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

  // Re-runs the last request after an error, without typing it again.
  function retry() {
    if (busy) return;
    let i = messages.length - 1;
    while (i >= 0 && messages[i].role !== "user") i--;
    if (i < 0) return;
    const base = messages.slice(0, i + 1);
    setMessages(base);
    run(base);
  }

  async function send(text: string) {
    if (!text.trim() || busy) return;
    const next: Msg[] = [...messages, { role: "user", text: text.trim() }];
    setMessages(next);
    setInput("");
    run(next);
  }

  async function run(next: Msg[]) {
    setBusy(true);
    setProgress({ steps: [], made: [], started: Date.now() });
    setNow(Date.now());
    try {
      const history = next.filter((m) => !m.error).map(({ role, text }) => ({ role, text }));
      let current = edits;
      let state: unknown = undefined;
      const changed: string[] = [];
      setProgress((p) => p && { ...p, steps: ["Reading the Drive"] });
      for (let round = 0; round < 16; round++) {
        let j: any = null;
        let ok = false;
        for (let attempt = 0; attempt < 5; attempt++) {
          const r = await fetch("/api/ai/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ messages: history, edits: current, state }),
          });
          if (r.status === 401) { window.location.href = "/login"; return; }
          const text = await r.text();
          try { j = JSON.parse(text); } catch { j = null; }
          if (r.ok && j) { ok = true; break; }
          if (r.status === 429 || r.status === 503) {
            const wait = r.status === 503 ? 15 : 30;
            setProgress((p) => p && { ...p, steps: [...p.steps.filter((s) => !s.startsWith("Waiting for Gemini")), r.status === 503 ? `Waiting for Gemini, it's busy (retrying in ${wait}s)` : `Waiting for Gemini's free limit (about ${wait}s)`] });
            await new Promise((res) => setTimeout(res, wait * 1000));
            continue;
          }
          if (r.status === 504 || (!j && attempt < 1)) { await new Promise((res) => setTimeout(res, 2000)); continue; }
          throw new Error(j?.error || (r.status === 504 ? "A step took too long. Try again, or ask for fewer videos at once." : `The AI didn't answer (error ${r.status}). Try again.`));
        }
        if (!ok) throw new Error(j?.error ? `${j.error} Try again in a few minutes.` : "The AI didn't answer. Try again.");
        current = j.edits;
        setEdits(j.edits);
        if (j.done) {
          setMessages((m) => [...m, { role: "assistant", text: j.reply, edits: changed }]);
          if (changed.length === 1 && !dirtyRef.current) setOpenIdRaw(changed[0]);
          return;
        }
        for (const e of j.created || []) changed.push(e.id);
        for (const e of j.updated || []) if (!changed.includes(e.id)) changed.push(e.id);
        setProgress((p) => p && {
          ...p,
          steps: [...p.steps.filter((s) => s !== "Deciding the next step" && !s.startsWith("Waiting for Gemini")), ...(j.steps || []), "Deciding the next step"],
          made: [...p.made, ...(j.created || []).map((e: EditPlan) => e.title)],
        });
        state = j.state;
      }
      setMessages((m) => [...m, { role: "assistant", text: "I stopped after many steps. The videos made so far are below; ask me to continue if you need more.", edits: changed }]);
    } catch (e) {
      setMessages((m) => [...m, { role: "assistant", text: (e as Error).message, error: true }]);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const committed = edits.find((e) => e.id === openId) || null;
  const dirty = !!(draft && committed && draft.id === committed.id && JSON.stringify(draft) !== JSON.stringify(committed));
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const open = draft && draft.id === openId ? draft : committed;
  // Keep the draft in step with the saved edit whenever there are no unsaved changes (e.g. the AI updated it).
  useEffect(() => {
    if (!committed) { setDraft(null); return; }
    setDraft((d) => (d && d.id === committed.id && JSON.stringify(d) !== JSON.stringify(committed) && dirtyRef.current ? d : committed));
  }, [committed]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveDraft = () => { if (draft) setEdits((list) => list.map((e) => (e.id === draft.id ? draft : e))); };
  const setOpenId = (id: string | null) => {
    if (id !== openId && dirtyRef.current) { setLeaving(() => () => { setOpenIdRaw(id); }); return; }
    setOpenIdRaw(id);
  };
  // Warn before closing the tab, or following a link away, with unsaved changes.
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => { if (dirtyRef.current) { e.preventDefault(); e.returnValue = ""; } };
    const click = (e: MouseEvent) => {
      const a = (e.target as HTMLElement)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || !dirtyRef.current || a.target === "_blank") return;
      e.preventDefault();
      e.stopPropagation();
      setLeaving(() => () => { window.location.href = a.href; });
    };
    window.addEventListener("beforeunload", before);
    document.addEventListener("click", click, true);
    try { setAutoSave(localStorage.getItem("amm-autosave") === "1"); } catch {}
    return () => { window.removeEventListener("beforeunload", before); document.removeEventListener("click", click, true); };
  }, []);
  const deleteEdit = (e: EditPlan) => {
    setAsk({
      title: `Delete “${e.title}”?`,
      body: "Are you sure? This removes the edit from Studio and can't be undone. Videos already saved to the Drive stay there.",
      yes: "Delete edit",
      onYes: () => {
        setEdits((l) => l.filter((x) => x.id !== e.id));
        if (openId === e.id) { dirtyRef.current = false; setDraft(null); setOpenIdRaw(null); }
      },
    });
  };
  const updateEdit = (p: EditPlan, opts?: { silent?: boolean }) => {
    setDraft(p);
    if (autoSave || (opts?.silent && !dirtyRef.current)) setEdits((list) => list.map((e) => (e.id === p.id ? p : e)));
  };
  const toggleAutoSave = (on: boolean) => {
    setAutoSave(on);
    try { localStorage.setItem("amm-autosave", on ? "1" : "0"); } catch {}
    if (on) saveDraft();
  };

  return (
    <div className={`studio${chatHidden ? " chat-hidden" : ""}`}>
      <div className="studio-tabs">
        <button className="chip" aria-pressed={mobileTab === "chat"} onClick={() => setMobileTab("chat")}>Chat</button>
        <button className="chip" aria-pressed={mobileTab === "edit"} onClick={() => setMobileTab("edit")}>{open ? "Editor" : `Edits${edits.length ? ` (${edits.length})` : ""}`}</button>
      </div>

      <section className={`chat-pane${mobileTab === "chat" ? " show" : ""}`} aria-label="AI chat">
        <div className="chat-head">
          <h1>Studio</h1>
          {cat && (
            <div className="cat-status">
              {learning ? (
                <span>Learning your files… {learning.done}/{learning.total}{learning.note ? ` · ${learning.note}` : ""}</span>
              ) : cat.pending.length ? (
                <button className="btn small ghost" onClick={learn}><ISpark size={15} />Teach the AI {cat.pending.length} file{cat.pending.length === 1 ? "" : "s"}</button>
              ) : (
                <span>The AI knows all {cat.total} photos and videos</span>
              )}
              <button className="icon-btn" onClick={refreshCatalogue} aria-label="Check the Drive for new files" title="Check the Drive for new files"><IRefresh size={16} /></button>
            </div>
          )}
          {messages.length > 0 && (
            <button className="btn small ghost" onClick={() => setAsk({ title: "Start a new chat?", body: "This clears the conversation. Your edits stay.", yes: "Clear chat", onYes: () => setMessages([]) })}>New chat</button>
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
              {m.error && i === messages.length - 1 && !busy && (
                <button className="btn small retry-btn" onClick={retry}>Try again</button>
              )}
              {m.edits?.length ? (
                <div className="edit-cards">
                  {m.edits.map((id) => {
                    const e = edits.find((x) => x.id === id);
                    if (!e) return null;
                    return <EditCard key={id} e={e} active={openId === id} onOpen={() => openEdit(id)} onDelete={() => deleteEdit(e)} />;
                  })}
                </div>
              ) : null}
            </div>
          ))}
          {busy && progress && (
            <div className="msg assistant">
              <div className="bubble progress-card" aria-live="polite">
                <div className="pc-head">
                  <span className="typing"><span /><span /><span /></span>
                  <strong>{progress.steps[progress.steps.length - 1] || "Starting"}…</strong>
                  <span className="pc-time">{Math.max(0, Math.round((now - progress.started) / 1000))}s</span>
                </div>
                {progress.made.length > 0 && <div className="pc-made">{progress.made.length} video{progress.made.length === 1 ? "" : "s"} made so far</div>}
                <ol className="pc-steps">
                  {progress.steps.slice(0, -1).slice(-6).map((s, i) => <li key={i}>{s}</li>)}
                </ol>
                {progress.made.length > 0 && (
                  <div className="edit-cards">
                    {edits.filter((e) => progress.made.includes(e.title)).map((e) => <EditCard key={e.id} e={e} onOpen={() => openEdit(e.id)} />)}
                  </div>
                )}
              </div>
            </div>
          )}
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
              <button className="chip back-chat" onClick={() => setMobileTab("chat")} aria-label="Back to chat">‹ Chat</button>
              <select value={open.id} onChange={(e) => setOpenId(e.target.value)} aria-label="Choose an edit">
                {edits.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
              </select>
              <button className="chip desk-only" onClick={() => setChatHidden((v) => !v)}>{chatHidden ? "Show chat" : "Hide chat"}</button>
              <button className="icon-btn" aria-label="All edits" title="All edits" onClick={() => setOpenId(null)}><IList size={18} /></button>
              <button className="icon-btn" aria-label="Delete this edit" title="Delete this edit" onClick={() => deleteEdit(open)}><ITrash size={18} /></button>
            </div>
            <Editor key={open.id} plan={open} onChange={updateEdit} dirty={dirty} autoSave={autoSave} onSaveEdit={saveDraft} onAutoSave={toggleAutoSave}
              onRevert={() => committed && setDraft(committed)} />
          </>
        ) : (
          edits.length ? (
            <div className="edit-list">
              <div className="edit-list-head">
                <button className="chip back-chat" onClick={() => setMobileTab("chat")} aria-label="Back to chat">‹ Chat</button>
                <h2>Your edits <small>{edits.length}</small></h2>
                {chatHidden && <button className="chip desk-only" onClick={() => setChatHidden(false)}>Show chat</button>}
                <button className="btn small ghost" onClick={() => setAsk({ title: `Delete all ${edits.length} edits?`, body: "Are you sure? Every edit is removed from Studio and this can't be undone. Videos already saved to the Drive stay there.", yes: "Delete all", onYes: () => { dirtyRef.current = false; setEdits([]); setDraft(null); setOpenIdRaw(null); } })}>Delete all</button>
              </div>
              <p className="hint">Newest first. Tap one to preview and tweak it. Studio keeps your 30 most recent edits on this device.</p>
              <div className="edit-cards">
                {[...edits].reverse().map((e) => <EditCard key={e.id} e={e} onOpen={() => openEdit(e.id)} onDelete={() => deleteEdit(e)} />)}
              </div>
            </div>
          ) : (
            <div className="edit-empty">
              <IVideo size={30} />
              <p>Videos the AI makes show up here, ready to preview, tweak and save.</p>
            </div>
          )
        )}
      </section>
      {ask && (
        <div className="dialog-back" onClick={() => setAsk(null)}>
          <div className="dialog" role="alertdialog" aria-modal="true" aria-label={ask.title} onClick={(e) => e.stopPropagation()}>
            <h2>{ask.title}</h2>
            <p>{ask.body}</p>
            <div className="row">
              <button className="btn ghost" autoFocus onClick={() => setAsk(null)}>Cancel</button>
              <button className="btn danger solid" onClick={() => { const f = ask.onYes; setAsk(null); f(); }}>{ask.yes}</button>
            </div>
          </div>
        </div>
      )}
      {leaving && (
        <div className="dialog-back" onClick={() => setLeaving(null)}>
          <div className="dialog" role="dialog" aria-modal="true" aria-label="Unsaved changes" onClick={(e) => e.stopPropagation()}>
            <h2>Save your changes?</h2>
            <p>You changed “{draft?.title}”. Save the changes before leaving, or leave without saving to go back to how it was.</p>
            <div className="row">
              <button className="btn ghost" onClick={() => setLeaving(null)}>Keep editing</button>
              <button className="btn ghost danger-text" onClick={() => { const go = leaving; setDraft(committed); dirtyRef.current = false; setLeaving(null); go(); }}>Leave without saving</button>
              <button className="btn" onClick={() => { const go = leaving; saveDraft(); dirtyRef.current = false; setLeaving(null); go(); }}>Save and leave</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function EditCard({ e, onOpen, active, onDelete }: { e: EditPlan; onOpen: () => void; active?: boolean; onDelete?: () => void }) {
  const first = e.clips[0];
  return (
    <div className={`edit-card${active ? " on" : ""}`}>
      <button className="ec-open" onClick={onOpen}>
        <span className="ec-thumb">{first && <img src={`/api/drive/file/${first.fileId}/thumb?s=240`} alt="" loading="lazy" />}</span>
        <span className="ec-meta">
          <strong>{e.title}</strong>
          <small>{e.platform === "tiktok" ? "TikTok" : e.platform === "instagram" ? "Instagram" : "Video"} · {e.format} · {Math.round(planDuration(e))}s · {e.clips.length} clips</small>
        </span>
      </button>
      {onDelete && <button className="icon-btn ec-del" aria-label={`Delete ${e.title}`} title="Delete" onClick={onDelete}><ITrash size={17} /></button>}
    </div>
  );
}
