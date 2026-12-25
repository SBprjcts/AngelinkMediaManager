"use client";
import { useEffect, useRef, useState } from "react";
import { Composer } from "@/lib/render";
import { FORMAT_SIZE, PINKS, planDuration, uid, type Clip, type EditPlan, type Format, type TextLayer } from "@/lib/edit";
import { FONT_GROUPS, DEFAULT_FONT, fontByKey, cssFamily } from "@/lib/fonts";
import { uploadToDrive } from "@/lib/upload";
import type { DriveFile } from "@/lib/types";
import { IPlay, IPlus, IClose } from "../icons";

const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const r1 = (n: number) => Math.round(n * 10) / 10;

export default function Editor({ plan, onChange }: { plan: EditPlan; onChange: (p: EditPlan) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const comp = useRef<Composer | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [sel, setSel] = useState<string | null>(plan.texts[0]?.id || null);
  const [tab, setTab] = useState<"clips" | "text" | "sound" | "caption">("clips");
  const [picker, setPicker] = useState<null | "clip" | "music">(null);
  const [saving, setSaving] = useState<null | "drive" | "device">(null);
  const [durations, setDurations] = useState<Record<string, number>>({});
  const history = useRef<EditPlan[]>([]);
  const future = useRef<EditPlan[]>([]);
  const dur = planDuration(plan);

  const change = (p: EditPlan) => { history.current.push(plan); future.current = []; onChange(p); };
  const undo = () => { const p = history.current.pop(); if (p) { future.current.push(plan); onChange(p); } };
  const redo = () => { const p = future.current.pop(); if (p) { history.current.push(plan); onChange(p); } };

  useEffect(() => {
    const c = new Composer(canvasRef.current!);
    c.onTime = setT;
    c.onEnd = () => setPlaying(false);
    comp.current = c;
    return () => c.destroy();
  }, []);
  useEffect(() => {
    comp.current?.setPlan(plan);
    // Learn source lengths so trims can't run past the end of a clip.
    for (const el of comp.current?.els.values() || []) {
      if (el instanceof HTMLVideoElement) {
        const id = el.src.split("/file/")[1]?.split("/")[0];
        const set = () => isFinite(el.duration) && setDurations((d) => (d[id] ? d : { ...d, [id]: el.duration }));
        if (el.readyState >= 1) set(); else el.addEventListener("loadedmetadata", set, { once: true });
      }
    }
  }, [plan]);
  // Once real clip lengths are known, pull in any cut that runs past the end of its clip.
  useEffect(() => {
    const fixed = plan.clips.map((c) => {
      const d = durations[c.fileId];
      if (c.kind !== "video" || !d || c.end <= d + 0.05) return c;
      const end = Math.max(0.3, d);
      return { ...c, start: Math.min(c.start, end - 0.3), end };
    });
    if (fixed.some((c, i) => c !== plan.clips[i])) onChange({ ...plan, clips: fixed });
  }, [durations]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input,textarea,select")) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      if (e.key === " ") { e.preventDefault(); toggle(); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const toggle = async () => {
    const c = comp.current!;
    if (c.playing) { c.pause(); setPlaying(false); } else { await c.play(); setPlaying(true); }
  };

  // On the preview: drag text to move it, pinch with two fingers to resize it, tap the video to play or pause.
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ id: string; dist: number; size: number } | null>(null);
  const tap = useRef<{ x: number; y: number; hit: boolean } | null>(null);
  const toCanvas = (e: React.PointerEvent) => {
    const cv = canvasRef.current!;
    const r = cv.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * cv.width, y: ((e.clientY - r.top) / r.height) * cv.height, W: cv.width, H: cv.height };
  };
  const gap = () => { const [a, b] = [...pts.current.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const onDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2) {
      // Second finger: pinch the selected (or just-grabbed) text.
      const id = drag.current?.id || sel;
      const tl = plan.texts.find((x) => x.id === id);
      drag.current = null;
      tap.current = null;
      if (tl) { pinch.current = { id: tl.id, dist: gap(), size: tl.size }; history.current.push(plan); }
      return;
    }
    const p = toCanvas(e);
    const id = comp.current!.hitText(p.x, p.y);
    tap.current = { x: e.clientX, y: e.clientY, hit: !!id };
    if (!id) return;
    const tl = plan.texts.find((x) => x.id === id)!;
    setSel(id);
    setTab("text");
    drag.current = { id, dx: tl.x * p.W - p.x, dy: tl.y * p.H - p.y };
    history.current.push(plan);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (tap.current && Math.hypot(e.clientX - tap.current.x, e.clientY - tap.current.y) > 8) tap.current = null;
    if (pinch.current && pts.current.size === 2) {
      const { id, dist, size } = pinch.current;
      const s = Math.round(Math.min(260, Math.max(24, size * (gap() / Math.max(1, dist)))));
      onChange({ ...plan, texts: plan.texts.map((x) => (x.id === id ? { ...x, size: s } : x)) });
      return;
    }
    if (!drag.current) return;
    const p = toCanvas(e);
    const { id, dx, dy } = drag.current;
    onChange({ ...plan, texts: plan.texts.map((x) => (x.id === id ? { ...x, x: r2((p.x + dx) / p.W), y: r2((p.y + dy) / p.H) } : x)) });
  };
  const onUp = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size < 2) pinch.current = null;
    if (tap.current && !tap.current.hit && e.type === "pointerup") toggle();
    tap.current = null;
    drag.current = null;
  };

  const setClip = (id: string, patch: Partial<Clip>) => change({ ...plan, clips: plan.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  const moveClip = (i: number, d: number) => {
    const clips = [...plan.clips];
    const j = i + d;
    if (j < 0 || j >= clips.length) return;
    [clips[i], clips[j]] = [clips[j], clips[i]];
    change({ ...plan, clips });
  };
  const setText = (id: string, patch: Partial<TextLayer>) => change({ ...plan, texts: plan.texts.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  const addText = () => {
    const tl: TextLayer = { id: uid(), text: "New text", font: DEFAULT_FONT, size: 80, color: "#ffffff", bg: null, outline: false, x: 0.5, y: 0.3, start: r1(t), end: r1(Math.min(dur, t + 3)), anim: "pop" };
    change({ ...plan, texts: [...plan.texts, tl] });
    setSel(tl.id);
  };
  const selText = plan.texts.find((x) => x.id === sel) || null;
  // The clip under the playhead, and where in that clip the playhead is.
  const here = (() => {
    let off = 0;
    for (let i = 0; i < plan.clips.length; i++) {
      const c = plan.clips[i];
      const len = c.end - c.start;
      if (t < off + len || i === plan.clips.length - 1) return { i, c, local: r1(Math.min(c.end, c.start + (t - off))) };
      off += len;
    }
    return null;
  })();
  const canSplit = !!here && here.local - here.c.start >= 0.3 && here.c.end - here.local >= 0.3;
  const split = () => {
    if (!here || !canSplit) return;
    const { i, c, local } = here;
    const a = { ...c, end: local };
    const b = c.kind === "photo" ? { ...c, id: uid(), start: 0, end: r1(c.end - local) } : { ...c, id: uid(), start: local };
    const clips = [...plan.clips];
    clips.splice(i, 1, a, b);
    change({ ...plan, clips });
  };
  const trimHere = (which: "start" | "end") => {
    if (!here) return;
    const { c, local } = here;
    if (which === "start" && c.kind === "video" && local <= c.end - 0.3) setClip(c.id, { start: local });
    if (which === "end" && local >= c.start + 0.3) setClip(c.id, { end: local });
  };
  const [W, H] = FORMAT_SIZE[plan.format];

  return (
    <div className="editor">
      <div className="ed-toolbar">
        <button className="btn small ghost" onClick={undo} disabled={!history.current.length}>Undo</button>
        <button className="btn small ghost" onClick={redo} disabled={!future.current.length}>Redo</button>
        <span className="ed-spacer" />
        <button className="btn small ghost save-btn" onClick={() => setSaving("device")}>Download</button>
        <button className="btn small save-btn" onClick={() => setSaving("drive")}>Save to Drive</button>
      </div>
      <div className="ed-stage">
        <div className="ed-canvas-wrap" style={{ aspectRatio: `${W} / ${H}` }}>
          <canvas ref={canvasRef} className="ed-canvas" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
        </div>
        <div className="ed-transport">
          <button className="play-btn" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>{playing ? <span className="pause-ico" /> : <IPlay size={18} />}</button>
          <span className="time">{fmt(Math.min(t, dur))} / {fmt(dur)}</span>
        </div>
        <Timeline plan={plan} t={Math.min(t, dur)} dur={dur} sel={sel} active={here?.c.id}
          onSeek={(x) => comp.current?.seek(x)}
          onText={(id) => { setSel(id); setTab("text"); }}
          onClip={() => setTab("clips")} />
      </div>

      <div className="ed-panel">
        <div className="views ed-tabs" role="tablist">
          {(["clips", "text", "sound", "caption"] as const).map((k) => (
            <button key={k} role="tab" className="chip" aria-pressed={tab === k} onClick={() => setTab(k)}>{k[0].toUpperCase() + k.slice(1)}</button>
          ))}
        </div>

        {tab === "clips" && (
          <div className="ed-list">
            <div className="ed-tools" aria-label="At the playhead">
              <button className="btn small ghost" onClick={split} disabled={!canSplit}>Split here</button>
              <button className="btn small ghost" onClick={() => trimHere("start")} disabled={!here || here.c.kind !== "video" || here.local > here.c.end - 0.3}>Start here</button>
              <button className="btn small ghost" onClick={() => trimHere("end")} disabled={!here || here.local < here.c.start + 0.3}>End here</button>
            </div>
            <p className="hint">These act on the clip under the playhead ({here ? `clip ${here.i + 1}` : "none"}). Move the playhead on the timeline first.</p>
            {plan.clips.map((c, i) => {
              const max = c.kind === "video" ? durations[c.fileId] || Math.max(c.end + 5, 10) : 15;
              return (
                <div key={c.id} className={`clip-row${here?.c.id === c.id ? " here" : ""}`}>
                  <img className="clip-thumb" src={`/api/drive/file/${c.fileId}/thumb?s=160`} alt="" />
                  <div className="clip-body">
                    <div className="clip-name" title={c.name}>{i + 1}. {c.name || "Clip"} <small>{r1(c.end - c.start)}s</small></div>
                    {c.kind === "video" ? (
                      <>
                        <label className="trim">Start <input type="range" min={0} max={max} step={0.1} value={c.start} onChange={(e) => setClip(c.id, { start: Math.min(+e.target.value, c.end - 0.3) })} /><input type="number" step={0.1} min={0} value={r1(c.start)} onChange={(e) => setClip(c.id, { start: Math.max(0, Math.min(+e.target.value, c.end - 0.3)) })} /></label>
                        <label className="trim">End <input type="range" min={0} max={max} step={0.1} value={c.end} onChange={(e) => setClip(c.id, { end: Math.max(+e.target.value, c.start + 0.3) })} /><input type="number" step={0.1} min={0} value={r1(c.end)} onChange={(e) => setClip(c.id, { end: Math.min(max, Math.max(+e.target.value, c.start + 0.3)) })} /></label>
                      </>
                    ) : (
                      <label className="trim">Shows for <input type="range" min={0.5} max={15} step={0.1} value={c.end} onChange={(e) => setClip(c.id, { end: +e.target.value })} /><input type="number" step={0.1} min={0.5} value={r1(c.end)} onChange={(e) => setClip(c.id, { end: Math.max(0.5, +e.target.value) })} /></label>
                    )}
                    <label className="check"><input type="checkbox" checked={!!c.zoom} onChange={(e) => setClip(c.id, { zoom: e.target.checked })} /> Slow zoom</label>
                  </div>
                  <div className="clip-actions">
                    <button className="icon-btn" onClick={() => moveClip(i, -1)} disabled={i === 0} aria-label="Move up">▲</button>
                    <button className="icon-btn" onClick={() => moveClip(i, 1)} disabled={i === plan.clips.length - 1} aria-label="Move down">▼</button>
                    <button className="icon-btn" onClick={() => change({ ...plan, clips: plan.clips.filter((x) => x.id !== c.id) })} disabled={plan.clips.length === 1} aria-label="Remove clip"><IClose size={16} /></button>
                  </div>
                </div>
              );
            })}
            <button className="btn ghost small" onClick={() => setPicker("clip")}><IPlus size={15} />Add clip</button>
            <div className="ed-row">
              <label className="field-inline">Format
                <select value={plan.format} onChange={(e) => change({ ...plan, format: e.target.value as Format })}>
                  <option value="9:16">9:16 Reels / TikTok</option>
                  <option value="4:5">4:5 Feed</option>
                  <option value="1:1">1:1 Square</option>
                  <option value="16:9">16:9 Wide</option>
                </select>
              </label>
              <label className="field-inline">Transitions
                <select value={plan.transition} onChange={(e) => change({ ...plan, transition: e.target.value as EditPlan["transition"] })}>
                  <option value="cut">Cut</option><option value="fade">Fade</option>
                </select>
              </label>
              <label className="field-inline">Filter
                <select value={plan.filter || "none"} onChange={(e) => change({ ...plan, filter: e.target.value as EditPlan["filter"] })}>
                  <option value="none">None</option><option value="warm">Warm</option><option value="pink">Pink glow</option><option value="bright">Bright</option><option value="bw">Black &amp; white</option>
                </select>
              </label>
            </div>
          </div>
        )}

        {tab === "text" && (
          <div className="ed-list">
            <div className="text-chips">
              {plan.texts.map((x) => (
                <button key={x.id} className="chip" aria-pressed={sel === x.id} onClick={() => { setSel(x.id); comp.current?.seek(x.start + 0.3); }}>{x.text.slice(0, 22) || "Text"}</button>
              ))}
              <button className="chip" onClick={addText}>+ Add text</button>
            </div>
            {selText ? (
              <div className="text-form">
                <textarea value={selText.text} onChange={(e) => setText(selText.id, { text: e.target.value })} rows={2} aria-label="Text" />
                <div className="field">Font
                  <FontPicker value={selText.font} onPick={(font) => setText(selText.id, { font })} />
                </div>
                <label className="field">Size <input type="range" min={24} max={260} value={selText.size} onChange={(e) => setText(selText.id, { size: +e.target.value })} /></label>
                <div className="field">Colour
                  <div className="swatches">
                    {PINKS.map((c) => <button key={c} className="swatch" style={{ background: c }} aria-label={c} aria-pressed={selText.color === c} onClick={() => setText(selText.id, { color: c })} />)}
                    <input type="color" value={selText.color} onChange={(e) => setText(selText.id, { color: e.target.value })} aria-label="Custom colour" />
                  </div>
                </div>
                <div className="field">Background box
                  <div className="swatches">
                    <button className="swatch none" aria-label="No box" aria-pressed={!selText.bg} onClick={() => setText(selText.id, { bg: null })}>⦸</button>
                    {PINKS.map((c) => <button key={c} className="swatch" style={{ background: c }} aria-label={c} aria-pressed={selText.bg === c} onClick={() => setText(selText.id, { bg: c })} />)}
                  </div>
                </div>
                <label className="check"><input type="checkbox" checked={selText.outline} onChange={(e) => setText(selText.id, { outline: e.target.checked })} /> Outline</label>
                <div className="ed-row">
                  <label className="field-inline">Appears <input type="number" step={0.1} min={0} max={dur} value={r1(selText.start)} onChange={(e) => setText(selText.id, { start: Math.max(0, +e.target.value) })} />s</label>
                  <label className="field-inline">Until <input type="number" step={0.1} min={0} max={dur} value={r1(selText.end)} onChange={(e) => setText(selText.id, { end: Math.min(dur, +e.target.value) })} />s</label>
                </div>
                <label className="field-inline">Animation
                  <select value={selText.anim} onChange={(e) => setText(selText.id, { anim: e.target.value as TextLayer["anim"] })}>
                    <option value="none">None</option><option value="pop">Pop</option><option value="fade">Fade</option><option value="slide">Slide up</option>
                  </select>
                </label>
                <p className="hint">Drag text on the video to move it. On a phone, pinch it with two fingers to resize.</p>
                <button className="btn danger small" onClick={() => { change({ ...plan, texts: plan.texts.filter((x) => x.id !== selText.id) }); setSel(null); }}>Delete text</button>
              </div>
            ) : <p className="hint">Add text, or tap text on the video to edit it.</p>}
          </div>
        )}

        {tab === "sound" && (
          <div className="ed-list">
            <label className="check"><input type="checkbox" checked={plan.audio.original} onChange={(e) => change({ ...plan, audio: { ...plan.audio, original: e.target.checked } })} /> Keep the clips&apos; own sound</label>
            {plan.audio.original && <label className="field">Clip volume <input type="range" min={0} max={1} step={0.05} value={plan.audio.originalVolume} onChange={(e) => change({ ...plan, audio: { ...plan.audio, originalVolume: +e.target.value } })} /></label>}
            <div className="field">Music
              {plan.audio.musicFileId ? (
                <div className="ed-row">
                  <span className="music-name">Track from Drive</span>
                  <button className="btn small ghost" onClick={() => setPicker("music")}>Change</button>
                  <button className="btn small danger" onClick={() => change({ ...plan, audio: { ...plan.audio, musicFileId: null } })}>Remove</button>
                </div>
              ) : <button className="btn small ghost" onClick={() => setPicker("music")}><IPlus size={15} />Add music from the Drive</button>}
            </div>
            {plan.audio.musicFileId && (
              <>
                <label className="field">Music volume <input type="range" min={0} max={1} step={0.05} value={plan.audio.musicVolume} onChange={(e) => change({ ...plan, audio: { ...plan.audio, musicVolume: +e.target.value } })} /></label>
                <label className="field-inline">Start the track at <input type="number" min={0} step={0.5} value={plan.audio.musicStart} onChange={(e) => change({ ...plan, audio: { ...plan.audio, musicStart: Math.max(0, +e.target.value) } })} />s</label>
              </>
            )}
            <p className="hint">Music comes from audio files in the Drive, for example a Music folder. Trending app sounds can be added when posting.</p>
          </div>
        )}

        {tab === "caption" && (
          <div className="ed-list">
            <label className="field">Title <input value={plan.title} onChange={(e) => onChange({ ...plan, title: e.target.value })} /></label>
            <textarea className="caption-box" value={plan.caption || ""} onChange={(e) => onChange({ ...plan, caption: e.target.value })} rows={8} placeholder="Caption and hashtags" aria-label="Caption" />
            <label className="field-inline">Platform
              <select value={plan.platform} onChange={(e) => onChange({ ...plan, platform: e.target.value as EditPlan["platform"] })}>
                <option value="tiktok">TikTok</option><option value="instagram">Instagram</option><option value="other">Other</option>
              </select>
            </label>
            <p className="hint">When you save, this caption is added to the captions doc in the folder you save to.</p>
          </div>
        )}
      </div>

      {picker && (
        <MediaPicker
          kind={picker === "music" ? "audio" : "media"}
          onClose={() => setPicker(null)}
          onPick={(f) => {
            if (picker === "music") change({ ...plan, audio: { ...plan.audio, musicFileId: f.id } });
            else {
              const isVid = f.mimeType.startsWith("video/");
              const len = Math.min(3, Number(f.videoMediaMetadata?.durationMillis || 3000) / 1000);
              change({ ...plan, clips: [...plan.clips, { id: uid(), fileId: f.id, name: f.name, kind: isVid ? "video" : "photo", start: 0, end: isVid ? len : 2.5, zoom: !isVid }] });
            }
            setPicker(null);
          }}
        />
      )}
      {saving && <SaveDialog mode={saving} plan={plan} comp={comp.current!} onClose={() => setSaving(null)} />}
    </div>
  );
}

/** A strip of the clips (sized by length) with the text layers under it. Tap or drag to move the playhead. */
function Timeline({ plan, t, dur, sel, active, onSeek, onText, onClip }: {
  plan: EditPlan; t: number; dur: number; sel: string | null; active?: string;
  onSeek: (t: number) => void; onText: (id: string) => void; onClip: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const scrub = useRef(false);
  const at = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.max(0, Math.min(dur, ((e.clientX - r.left) / r.width) * dur));
  };
  // Put overlapping text bars on separate lanes.
  const lanes: number[] = [];
  const bars = [...plan.texts].sort((a, b) => a.start - b.start).map((x) => {
    let lane = lanes.findIndex((end) => end <= x.start + 0.01);
    if (lane < 0) { lane = lanes.length; lanes.push(0); }
    lanes[lane] = x.end;
    return { x, lane };
  });
  const pct = (s: number) => `${(s / (dur || 1)) * 100}%`;
  return (
    <div className="tl" ref={ref} style={{ ["--lanes" as string]: Math.max(1, lanes.length) }}
      onPointerDown={(e) => { scrub.current = true; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); onSeek(at(e)); }}
      onPointerMove={(e) => scrub.current && onSeek(at(e))}
      onPointerUp={() => { scrub.current = false; }} onPointerCancel={() => { scrub.current = false; }}>
      <div className="tl-clips">
        {plan.clips.map((c) => (
          <div key={c.id} className={`tl-clip${active === c.id ? " on" : ""}`} style={{ flexGrow: c.end - c.start, backgroundImage: `url(/api/drive/file/${c.fileId}/thumb?s=160)` }}
            onClick={onClip} />
        ))}
      </div>
      <div className="tl-texts">
        {bars.map(({ x, lane }) => (
          <button key={x.id} className={`tl-text${sel === x.id ? " on" : ""}`} style={{ left: pct(x.start), width: pct(Math.max(0.2, x.end - x.start)), top: `calc(${lane} * 20px)` }}
            onPointerDown={(e) => { e.stopPropagation(); onText(x.id); onSeek(Math.min(x.end, x.start + 0.3)); }}>{x.text}</button>
        ))}
      </div>
      <div className="tl-head" style={{ left: pct(t) }} />
    </div>
  );
}

/** Fonts shown in their own lettering, grouped by platform. */
function FontPicker({ value, onPick }: { value: string; onPick: (key: string) => void }) {
  return (
    <div className="font-picker">
      {FONT_GROUPS.map((g) => (
        <div key={g.group} className="font-group">
          <small>{g.group}</small>
          <div className="font-row">
            {g.fonts.map((f) => (
              <button key={f.key} className="font-opt" aria-pressed={value === f.key} onClick={() => onPick(f.key)}
                style={{ fontFamily: cssFamily(f), fontWeight: f.weight, textTransform: f.upper ? "uppercase" : undefined, textShadow: f.glow ? "0 0 6px var(--pink)" : undefined }}>
                {f.label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

const r2 = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;

function MediaPicker({ kind, onPick, onClose }: { kind: "media" | "audio"; onPick: (f: DriveFile) => void; onClose: () => void }) {
  const [files, setFiles] = useState<DriveFile[] | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    fetch(`/api/drive/search?view=${kind}${kind === "media" ? "&raw=1" : ""}`).then((r) => r.json()).then((j) => setFiles(j.files || [])).catch(() => setFiles([]));
  }, [kind]);
  const shown = (files || []).filter((f) => f.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="dialog-back" onClick={onClose}>
      <div className="dialog picker" role="dialog" aria-modal="true" aria-label="Choose from the Drive" onClick={(e) => e.stopPropagation()}>
        <h2>{kind === "audio" ? "Choose music" : "Add a clip from Raw Videos"}</h2>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search" />
        <div className="picker-list">
          {!files && <p className="hint">Loading…</p>}
          {files && !shown.length && <p className="hint">{kind === "audio" ? "No audio files in the Drive yet. Add a Music folder with tracks." : "Nothing found."}</p>}
          {shown.map((f) => (
            <button key={f.id} className="picker-item" onClick={() => onPick(f)}>
              {kind === "media" ? <img src={`/api/drive/file/${f.id}/thumb?s=160`} alt="" loading="lazy" /> : <span className="music-ico">♪</span>}
              <span>{f.name}</span>
            </button>
          ))}
        </div>
        <div className="row"><button className="btn ghost" onClick={onClose}>Cancel</button></div>
      </div>
    </div>
  );
}

/** Gives a finished video to the person: the share sheet on phones (so "Save Video" puts it in Photos), a normal download elsewhere. */
async function downloadVideo(blob: Blob, filename: string) {
  const file = new File([blob], filename, { type: blob.type });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  const touch = window.matchMedia("(pointer: coarse)").matches;
  if (touch && nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file] }); return; } catch (e) { if ((e as Error).name === "AbortError") return; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function SaveDialog({ mode, plan, comp, onClose }: { mode: "drive" | "device"; plan: EditPlan; comp: Composer; onClose: () => void }) {
  const [dest, setDest] = useState<{ suggested: { id: string; path: string } | null; folders: { id: string; path: string }[] } | null>(null);
  const [folder, setFolder] = useState("");
  const [name, setName] = useState(plan.title.replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "_") || "angelink_edit");
  const [addCaption, setAddCaption] = useState(!!plan.caption);
  const [stage, setStage] = useState<"ready" | "prepare" | "render" | "upload" | "done" | "error">("ready");
  const [prep, setPrep] = useState({ d: 0, n: 0 });
  const [progress, setProgress] = useState(0);
  const [msg, setMsg] = useState("");
  const [video, setVideo] = useState<{ blob: Blob; filename: string } | null>(null);
  useEffect(() => {
    if (mode !== "drive") return;
    fetch(`/api/save/destination?platform=${plan.platform}`).then((r) => r.json()).then((j) => { setDest(j); setFolder(j.suggested?.id || j.folders?.[0]?.id || ""); }).catch(() => setDest({ suggested: null, folders: [] }));
  }, [plan.platform, mode]);
  const webmNote = (ext: string) => (ext === "webm" ? " This browser made a WebM file; Chrome on a computer or Safari makes MP4, which Instagram needs." : "");
  const go = async () => {
    try {
      setStage("prepare");
      setProgress(0);
      await comp.prepare((d, n) => { setPrep({ d, n }); setProgress(n ? d / n : 1); });
      setStage("render");
      setProgress(0);
      const out = await comp.export(setProgress);
      const filename = `${name.trim()}.${out.ext}`;
      setVideo({ blob: out.blob, filename });
      if (mode === "device") {
        setMsg(`“${filename}” is ready.${webmNote(out.ext)}`);
        setStage("done");
        return;
      }
      setStage("upload");
      setProgress(0);
      const file = await uploadToDrive(out.blob, { parentId: folder, name: filename, mimeType: out.mime, onProgress: setProgress });
      let note = "";
      if (addCaption && plan.caption?.trim()) {
        const r = await fetch("/api/save/caption", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folderId: folder, title: file.name, caption: plan.caption, platform: plan.platform }) });
        const j = await r.json().catch(() => ({}));
        note = r.ok ? ` Caption added to “${j.docName}”.` : " The caption couldn't be added to the doc.";
      }
      setMsg(`Saved “${file.name}” to ${dest?.folders.find((f) => f.id === folder)?.path || "the Drive"}.${note}${webmNote(out.ext)}`);
      setStage("done");
    } catch (e) {
      setMsg((e as Error).message + (video ? " The video was made, so you can still download it." : ""));
      setStage("error");
    }
  };
  const busy = stage === "prepare" || stage === "render" || stage === "upload";
  return (
    <div className="dialog-back" onClick={busy ? undefined : onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={mode === "drive" ? "Save to Drive" : "Download"} onClick={(e) => e.stopPropagation()}>
        <h2>{mode === "drive" ? "Save to Drive" : "Download to this device"}</h2>
        {stage === "ready" && (
          <>
            <label className="field">File name <input value={name} onChange={(e) => setName(e.target.value)} /></label>
            {mode === "drive" && (
              <>
                <label className="field">Folder
                  <select value={folder} onChange={(e) => setFolder(e.target.value)} disabled={!dest}>
                    {!dest && <option>Loading folders…</option>}
                    {dest?.folders.map((f) => <option key={f.id} value={f.id}>{f.path}{f.id === dest.suggested?.id ? " (suggested)" : ""}</option>)}
                  </select>
                </label>
                {plan.caption && <label className="check"><input type="checkbox" checked={addCaption} onChange={(e) => setAddCaption(e.target.checked)} /> Add the caption to this folder&apos;s captions doc</label>}
              </>
            )}
            <p className="hint">The video is built frame by frame on this device. Keep this tab open until it&apos;s done.</p>
            <div className="row">
              <button className="btn ghost" onClick={onClose}>Cancel</button>
              <button className="btn" onClick={go} disabled={(mode === "drive" && !folder) || !name.trim()}>{mode === "drive" ? "Save" : "Make video"}</button>
            </div>
          </>
        )}
        {busy && (
          <>
            <p>{stage === "prepare" ? `Getting clips ready… ${prep.d} of ${prep.n}` : stage === "render" ? `Making the video… ${Math.round(progress * 100)}%` : "Uploading to Drive…"}</p>
            <div className="bar"><i style={{ width: `${Math.round(progress * 100)}%` }} /></div>
          </>
        )}
        {(stage === "done" || stage === "error") && (
          <>
            <p style={{ color: stage === "error" ? "var(--danger)" : undefined }}>{msg}</p>
            <div className="row">
              {video && <button className="btn ghost" onClick={() => downloadVideo(video.blob, video.filename)}>Download to device</button>}
              <button className="btn" onClick={onClose}>Close</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
