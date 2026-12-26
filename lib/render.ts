"use client";
// Plays and renders an edit plan on a <canvas>: video clips and photos, text layers,
// filters, fades and sound. Export builds the file frame by frame (WebCodecs via mediabunny).
import { FORMAT_SIZE, planDuration, type Clip, type EditPlan, type TextLayer } from "./edit";
import { cssFamily, fontByKey } from "./fonts";

type MediaEl = HTMLVideoElement | HTMLImageElement;
export type TextBox = { id: string; x: number; y: number; w: number; h: number };

const src = (fileId: string) => `/api/drive/file/${fileId}/content`;
const ease = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const FILTERS: Record<string, string> = {
  none: "none",
  warm: "sepia(0.25) saturate(1.2) brightness(1.03)",
  pink: "sepia(0.15) hue-rotate(-20deg) saturate(1.3) brightness(1.05)",
  bright: "brightness(1.12) contrast(1.05) saturate(1.15)",
  bw: "grayscale(1) contrast(1.1)",
};

export class Composer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  plan: EditPlan | null = null;
  els = new Map<string, MediaEl>();
  music: HTMLAudioElement | null = null;
  t = 0;
  playing = false;
  boxes: TextBox[] = [];
  onTime?: (t: number) => void;
  onEnd?: () => void;
  onState?: (s: { loading: boolean }) => void;
  private blobs = new Map<string, string>(); // fileId -> object URL of a downloaded clip
  private fetching = new Map<string, Promise<void>>();
  private raf = 0;
  private exporting = false; // while recording, the clock is the wall clock so length is exact
  private lastJump = 0;
  private track: (MediaStreamTrack & { requestFrame?: () => void }) | null = null;
  private drewFrame = false;
  /** The preview draws at a lower resolution (lighter on phones); exports always use full size. */
  previewScale = typeof window !== "undefined" && matchMedia("(pointer: coarse)").matches ? 0.5 : 0.75;
  private rendering = false; // frame-by-frame export in progress: the live loop stays out of the way
  private offline: { img: CanvasImageSource; w: number; h: number } | null = null;
  private lastTs = 0;
  private active = -1;
  private audio?: { ctx: AudioContext; master: GainNode; rec: MediaStreamAudioDestinationNode; gains: Map<MediaEl | HTMLAudioElement, GainNode> };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d")!;
    const loop = (ts: number) => { this.tick(ts); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.pause();
    for (const el of this.els.values()) if (el instanceof HTMLVideoElement) { el.removeAttribute("src"); el.load(); }
    this.els.clear();
    for (const u of this.blobs.values()) URL.revokeObjectURL(u);
    this.blobs.clear();
    this.music?.pause();
    this.audio?.ctx.close().catch(() => {});
  }

  get duration() { return this.plan ? planDuration(this.plan) : 0; }

  private key(c: Clip) { return `${c.id}:${c.fileId}`; }

  setPlan(plan: EditPlan) {
    const prevMusic = this.plan?.audio.musicFileId;
    this.plan = plan;
    this.sizeCanvas(this.previewScale);
    const keep = new Set(plan.clips.map((c) => this.key(c)));
    for (const [k, el] of this.els) if (!keep.has(k)) { if (el instanceof HTMLVideoElement) { el.pause(); el.removeAttribute("src"); el.load(); } this.els.delete(k); }
    for (const c of plan.clips) {
      if (this.els.has(this.key(c))) continue;
      if (c.kind === "photo") {
        const img = new Image();
        img.src = src(c.fileId);
        img.decoding = "async";
        this.els.set(this.key(c), img);
      } else {
        const v = document.createElement("video");
        v.src = this.blobs.get(c.fileId) || src(c.fileId);
        v.preload = "auto";
        v.playsInline = true;
        v.crossOrigin = "anonymous";
        v.addEventListener("loadedmetadata", () => { if (!this.playing) v.currentTime = c.start; }, { once: true });
        this.els.set(this.key(c), v);
        this.connect(v);
      }
    }
    if (plan.audio.musicFileId !== prevMusic) {
      this.music?.pause();
      this.music = null;
      if (plan.audio.musicFileId) {
        const a = new Audio(src(plan.audio.musicFileId));
        a.preload = "auto";
        a.crossOrigin = "anonymous";
        this.music = a;
        this.connect(a);
      }
    }
    this.applyVolumes();
    for (const c of plan.clips) if (c.kind === "video") this.prefetch(c.fileId);
    if (this.t > this.duration) this.t = 0;
    if (!this.playing) this.seek(this.t);
  }

  onBoxes?: () => void;
  private boxKey = "";
  /** Sets the preview's drawing resolution (fraction of full size) to suit how big it's shown. */
  setPreviewScale(k: number) {
    if (Math.abs(k - this.previewScale) < 0.04) return;
    this.previewScale = k;
    if (this.rendering) return;
    this.sizeCanvas(k);
    this.drewFrame = false;
    this.draw();
  }

  private sizeCanvas(k: number) {
    if (!this.plan) return;
    const [w, h] = FORMAT_SIZE[this.plan.format];
    const W = Math.round(w * k / 2) * 2, H = Math.round(h * k / 2) * 2;
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
  }

  /**
   * Downloads a clip into the browser when it's small enough (under 80 MB, 40 MB on phones),
   * so playback and recording read it from memory instead of streaming it from Drive.
   */
  prefetch(fileId: string): Promise<void> {
    if (this.blobs.has(fileId)) return Promise.resolve();
    const running = this.fetching.get(fileId);
    if (running) return running;
    const limit = matchMedia("(pointer: coarse)").matches ? 40e6 : 80e6;
    const job = (async () => {
      try {
        const meta = await (await fetch(`/api/drive/file/${fileId}`)).json();
        if (!meta.size || Number(meta.size) > limit) return;
        const res = await fetch(src(fileId));
        if (!res.ok) return;
        const url = URL.createObjectURL(await res.blob());
        this.blobs.set(fileId, url);
        // Swap the streaming source for the downloaded copy where it isn't playing.
        for (const c of this.plan?.clips || []) {
          if (c.fileId !== fileId) continue;
          const el = this.els.get(this.key(c));
          if (!(el instanceof HTMLVideoElement) || (this.playing && !el.paused)) continue;
          const at = el.currentTime || c.start;
          el.src = url;
          el.addEventListener("loadedmetadata", () => { el.currentTime = at; }, { once: true });
        }
      } catch { /* keep streaming */ }
    })();
    this.fetching.set(fileId, job);
    return job;
  }

  /** Gets every clip ready before recording: downloads small ones, buffers the rest. */
  async prepare(onProgress?: (done: number, total: number) => void) {
    const ids = [...new Set((this.plan?.clips || []).filter((c) => c.kind === "video").map((c) => c.fileId))];
    let done = 0;
    onProgress?.(0, ids.length);
    await Promise.all(ids.map((id) => this.prefetch(id).then(() => onProgress?.(++done, ids.length))));
    // Make sure each clip can play from its start point, and name any that can't.
    await Promise.all((this.plan?.clips || []).map((c, i) => this.waitReady(i, c)));
    const bad = (this.plan?.clips || []).filter((c) => {
      const el = this.els.get(this.key(c));
      return el instanceof HTMLVideoElement && (el.error || el.readyState < 2);
    });
    if (bad.length) {
      const names = [...new Set(bad.map((c) => c.name || "a clip"))].join(", ");
      const codec = bad.some((c) => this.els.get(this.key(c)) instanceof HTMLVideoElement && (this.els.get(this.key(c)) as HTMLVideoElement).error);
      throw new Error(codec
        ? `${names} can't be played in this browser (iPhone HEVC video). Save from Safari or Chrome on a Mac, or swap that clip.`
        : `${names} took too long to load from the Drive. Try again, or swap it for a smaller clip.`);
    }
  }

  // Routes media sound through Web Audio so it can be mixed and recorded.
  private ensureAudio() {
    if (this.audio) return this.audio;
    const ctx = new AudioContext();
    const master = ctx.createGain();
    const rec = ctx.createMediaStreamDestination();
    master.connect(ctx.destination);
    master.connect(rec);
    this.audio = { ctx, master, rec, gains: new Map() };
    for (const el of this.els.values()) if (el instanceof HTMLVideoElement) this.connect(el);
    if (this.music) this.connect(this.music);
    return this.audio;
  }
  private connect(el: HTMLVideoElement | HTMLAudioElement) {
    if (!this.audio || this.audio.gains.has(el)) return;
    try {
      const node = this.audio.ctx.createMediaElementSource(el);
      const g = this.audio.ctx.createGain();
      node.connect(g).connect(this.audio.master);
      this.audio.gains.set(el, g);
      this.applyVolumes();
    } catch { /* already connected */ }
  }
  private applyVolumes() {
    if (!this.plan) return;
    const a = this.plan.audio;
    for (const el of this.els.values()) {
      if (!(el instanceof HTMLVideoElement)) continue;
      const vol = a.original ? a.originalVolume : 0;
      const g = this.audio?.gains.get(el);
      if (g) g.gain.value = vol; else el.volume = vol;
    }
    if (this.music) {
      const g = this.audio?.gains.get(this.music);
      if (g) g.gain.value = a.musicVolume; else this.music.volume = a.musicVolume;
    }
  }

  // Which clip is on screen at time t, and where.
  private locate(t: number) {
    const clips = this.plan?.clips || [];
    let off = 0;
    for (let i = 0; i < clips.length; i++) {
      const len = clips[i].end - clips[i].start;
      if (t < off + len || i === clips.length - 1) return { i, off, local: Math.min(clips[i].end, clips[i].start + (t - off)) };
      off += len;
    }
    return { i: -1, off: 0, local: 0 };
  }

  seek(t: number) {
    if (!this.plan) return;
    this.t = Math.max(0, Math.min(t, this.duration));
    const { i, local } = this.locate(this.t);
    this.active = i;
    this.plan.clips.forEach((c, j) => {
      const el = this.els.get(this.key(c));
      if (!(el instanceof HTMLVideoElement)) return;
      if (j === i) { if (Math.abs(el.currentTime - local) > 0.05) el.currentTime = local; if (this.playing) el.play().catch(() => {}); }
      else { el.pause(); if (el.readyState >= 1 && Math.abs(el.currentTime - c.start) > 0.05) el.currentTime = c.start; }
    });
    if (this.music) { this.music.currentTime = this.plan.audio.musicStart + this.t; if (this.playing) this.music.play().catch(() => {}); else this.music.pause(); }
    this.draw();
    this.onTime?.(this.t);
  }

  async play() {
    if (!this.plan || !this.plan.clips.length) return;
    const a = this.ensureAudio();
    if (a.ctx.state === "suspended") await a.ctx.resume();
    if (this.t >= this.duration - 0.05) this.t = 0;
    this.playing = true;
    this.lastTs = 0;
    this.seek(this.t);
  }

  pause() {
    this.playing = false;
    for (const el of this.els.values()) if (el instanceof HTMLVideoElement) { el.pause(); el.playbackRate = 1; }
    this.music?.pause();
  }

  private tick(ts: number) {
    if (!this.plan || this.rendering) return;
    if (this.playing) {
      const dt = this.lastTs ? Math.min(0.25, (ts - this.lastTs) / 1000) : 0;
      this.lastTs = ts;
      const { i, off } = this.locate(this.t);
      const clip = this.plan.clips[i];
      const el = clip && this.els.get(this.key(clip));
      if (i !== this.active) { this.active = i; this.seek(this.t); }
      if (this.exporting) {
        // Recording: time always moves forward, and videos are nudged to keep up.
        this.t += dt;
        if (el instanceof HTMLVideoElement) {
          const want = clip.start + (this.t - off);
          if (el.paused && el.readyState >= 2) el.play().catch(() => {});
          const drift = el.currentTime - want; // below 0 = the clip is behind
          if (!el.seeking && Math.abs(drift) > 1.5 && ts - this.lastJump > 2000) {
            // Far off (e.g. after a long stall): jump once, then let it play.
            el.currentTime = Math.min(want, clip.end);
            el.playbackRate = 1;
            this.lastJump = ts;
          } else {
            // Slightly off: speed up or slow down a touch instead of jumping, so it never freezes.
            el.playbackRate = drift < -0.12 ? 1.2 : drift > 0.12 ? 0.85 : 1;
          }
        }
      } else if (el instanceof HTMLVideoElement) {
        if (!el.paused && !el.seeking) this.t = off + (el.currentTime - clip.start);
        else if (el.paused && !el.seeking && el.readyState >= 2) el.play().catch(() => {});
        if (el.currentTime >= clip.end - 0.02 || el.ended) this.t = off + (clip.end - clip.start) + 0.001;
      } else {
        this.t += dt;
      }
      if (this.t >= this.duration) {
        this.t = this.duration;
        this.pause();
        this.draw();
        this.onTime?.(this.t);
        this.onEnd?.();
        return;
      }
      this.onTime?.(this.t);
    }
    this.draw();
  }

  draw() {
    const p = this.plan;
    const { ctx, canvas } = this;
    const W = canvas.width, H = canvas.height;
    // If the clip on screen isn't ready yet, keep the last picture rather than flashing black.
    if (p && p.clips.length && this.drewFrame && !this.rendering) {
      const c = p.clips[this.locate(this.t).i];
      const e = c && this.els.get(this.key(c));
      if (e instanceof HTMLVideoElement && (e.readyState < 2 || e.seeking) && !e.error) return;
    }
    ctx.save();
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    if (p && p.clips.length) {
      const { i, off, local } = this.locate(this.t);
      const clip = p.clips[i];
      const el = clip && this.els.get(this.key(clip));
      const off_ = this.rendering && clip?.kind === "video" ? this.offline : null;
      if (el || off_) {
        let ready: boolean, iw: number, ih: number, img: CanvasImageSource;
        if (off_) { ready = true; iw = off_.w; ih = off_.h; img = off_.img; }
        else if (el instanceof HTMLVideoElement) { ready = el.readyState >= 2; iw = el.videoWidth; ih = el.videoHeight; img = el; }
        else { const im = el as HTMLImageElement; ready = im.complete && im.naturalWidth > 0; iw = im.naturalWidth; ih = im.naturalHeight; img = im; }
        if (ready && iw && ih) {
          const len = clip.end - clip.start;
          const into = this.t - off;
          const zoom = clip.zoom ? 1 + 0.08 * (into / Math.max(0.1, len)) : 1;
          const s = Math.max(W / iw, H / ih) * zoom;
          ctx.filter = FILTERS[p.filter || "none"] || "none";
          let alpha = 1;
          if (p.transition === "fade") {
            const edge = 0.25;
            if (i > 0 && into < edge) alpha = into / edge;
            if (i < p.clips.length - 1 && len - into < edge) alpha = Math.min(alpha, (len - into) / edge);
          }
          ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
          ctx.drawImage(img, (W - iw * s) / 2, (H - ih * s) / 2, iw * s, ih * s);
          this.drewFrame = true;
          ctx.globalAlpha = 1;
          ctx.filter = "none";
          void local;
        } else if (this.drewFrame) {
          // Clip not ready yet: keep the last picture instead of flashing a loading screen.
          ctx.restore();
          if (this.exporting) this.track?.requestFrame?.();
          return;
        } else {
          this.loadingFrame(W, H);
        }
      }
    }
    this.boxes = [];
    for (const tl of p?.texts || []) this.drawText(tl, W, H);
    ctx.restore();
    if (this.exporting) this.track?.requestFrame?.();
    if (!this.rendering && this.onBoxes) {
      const k = this.boxes.map((b) => `${b.id}:${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.w)},${Math.round(b.h)}`).join("|");
      if (k !== this.boxKey) { this.boxKey = k; this.onBoxes(); }
    }
  }

  private loadingFrame(W: number, H: number) {
    const { ctx } = this;
    ctx.fillStyle = "#2a0a1c";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#f4a7c9";
    ctx.font = `700 ${W * 0.04}px "Quicksand Variable", sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText("Loading clip…", W / 2, H / 2);
  }

  private drawText(tl: TextLayer, W: number, H: number) {
    if (this.t < tl.start || this.t >= tl.end) return;
    const { ctx } = this;
    const f = fontByKey(tl.font);
    const scale = W / 1080;
    const into = this.t - tl.start;
    let k = 1, alpha = 1, dy = 0;
    if (tl.anim === "pop") k = 0.6 + 0.4 * ease(into / 0.25);
    if (tl.anim === "fade") alpha = ease(into / 0.35);
    if (tl.anim === "slide") { dy = (1 - ease(into / 0.35)) * 60 * scale; alpha = ease(into / 0.35); }
    const outFade = Math.min(1, (tl.end - this.t) / 0.15);
    alpha *= Math.max(0, outFade);
    alpha *= tl.opacity ?? 1;
    const size = tl.size * scale;
    ctx.font = `${f.weight} ${size}px ${cssFamily(f)}`;
    const c2 = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
    if ("letterSpacing" in c2) c2.letterSpacing = `${(tl.spacing || 0) * size}px`;
    const align = tl.align || "center";
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    const text = f.upper ? tl.text.toUpperCase() : tl.text;
    const maxW = W * 0.86;
    const lines: string[] = [];
    for (const para of text.split("\n")) {
      let line = "";
      for (const word of para.split(" ")) {
        const test = line ? `${line} ${word}` : word;
        if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = word; } else line = test;
      }
      lines.push(line);
    }
    const lh = size * 1.18;
    const widths = lines.map((l) => ctx.measureText(l).width);
    const bw = Math.max(...widths, 1);
    const bh = lh * lines.length;
    const cx = tl.x * W, cy = tl.y * H + dy;
    this.boxes.push({ id: tl.id, x: cx - bw / 2 - size * 0.4, y: cy - bh / 2 - size * 0.3, w: bw + size * 0.8, h: bh + size * 0.6 });
    const ax = align === "left" ? -bw / 2 : align === "right" ? bw / 2 : 0; // where each line is anchored
    const lineLeft = (w: number) => (align === "left" ? -bw / 2 : align === "right" ? bw / 2 - w : -w / 2);
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.translate(cx, cy);
    if (tl.rotate) ctx.rotate((tl.rotate * Math.PI) / 180);
    ctx.scale(k, k);
    if (tl.bg) {
      ctx.fillStyle = tl.bg;
      lines.forEach((_, n) => {
        const w = widths[n] + size * 0.6, h = lh + size * 0.12;
        const y = -bh / 2 + n * lh - size * 0.06;
        roundRect(ctx, lineLeft(widths[n]) - size * 0.3, y, w, h, size * 0.22);
        ctx.fill();
      });
    }
    const autoShadow = tl.shadow ?? (!tl.bg && !tl.outline);
    lines.forEach((l, n) => {
      const y = -bh / 2 + lh * (n + 0.5);
      if (f.glow) { ctx.shadowColor = tl.color; ctx.shadowBlur = size * 0.45; }
      else if (autoShadow) { ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = size * 0.12; ctx.shadowOffsetY = size * 0.03; }
      if (tl.outline) { ctx.lineJoin = "round"; ctx.lineWidth = size * 0.14; ctx.strokeStyle = isLight(tl.color) ? "#000" : "#fff"; ctx.strokeText(l, ax, y); }
      ctx.fillStyle = tl.color;
      ctx.fillText(l, ax, y);
      if (f.glow) { ctx.shadowBlur = size * 0.15; ctx.fillText(l, ax, y); }
      ctx.shadowColor = "transparent"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    });
    if ("letterSpacing" in c2) c2.letterSpacing = "0px";
    ctx.restore();
  }

  /**
   * Builds the video file frame by frame: each source frame is decoded at its exact time,
   * drawn with the text, and encoded straight into an MP4. Nothing depends on live playback,
   * so there's no stutter or black frames. Falls back to live recording only if this browser
   * can't encode video this way.
   */
  async export(onProgress?: (f: number) => void): Promise<{ blob: Blob; ext: string; mime: string }> {
    if (!this.plan) throw new Error("Nothing to export");
    const mb = await import("mediabunny");
    this.sizeCanvas(1);
    const [W, H] = [this.canvas.width, this.canvas.height];
    const mp4Video = await mb.canEncodeVideo("avc", { width: W, height: H, bitrate: 12e6 });
    const aacCfg = { numberOfChannels: 2, sampleRate: 48000, bitrate: 192e3 };
    if (mp4Video && !(await mb.canEncodeAudio("aac", aacCfg))) {
      // Some browsers (e.g. older Safari, Linux) have no built-in AAC encoder: use a bundled one so sound is never lost.
      try { (await import("@mediabunny/aac-encoder")).registerAacEncoder(); } catch { /* fall through */ }
    }
    const aac = mp4Video && (await mb.canEncodeAudio("aac", aacCfg));
    const opusMp4 = mp4Video && !aac && (await mb.canEncodeAudio("opus", { numberOfChannels: 2, sampleRate: 48000, bitrate: 192e3 }));
    const webm = !mp4Video && (await mb.canEncodeVideo("vp9", { width: W, height: H, bitrate: 12e6 })) && (await mb.canEncodeAudio("opus"));
    try {
      if (!mp4Video && !webm) return await this.exportLive(onProgress);
      return await this.exportFrames(mb, { video: mp4Video ? "avc" : "vp9", audio: aac ? "aac" : opusMp4 || webm ? "opus" : null, mp4: !!mp4Video }, onProgress);
    } finally {
      this.sizeCanvas(this.previewScale);
      this.draw();
    }
  }

  private async exportFrames(
    mb: typeof import("mediabunny"),
    codecs: { video: "avc" | "vp9"; audio: "aac" | "opus" | null; mp4: boolean },
    onProgress?: (f: number) => void,
  ): Promise<{ blob: Blob; ext: string; mime: string }> {
    const plan = this.plan!;
    const FPS = 30;
    const W = this.canvas.width, H = this.canvas.height;
    const total = Math.max(1, Math.round(planDuration(plan) * FPS));
    const dur = total / FPS;
    this.pause();

    // Open every video clip for frame-accurate decoding.
    const inputs: { dispose(): void }[] = [];
    const open = new Map<string, Promise<{ input: import("mediabunny").Input; video: import("mediabunny").InputVideoTrack | null; audio: import("mediabunny").InputAudioTrack | null }>>();
    const openFile = (fileId: string) => {
      let job = open.get(fileId);
      if (!job) {
        job = (async () => {
          const blobUrl = this.blobs.get(fileId);
          const source = blobUrl ? new mb.BlobSource(await (await fetch(blobUrl)).blob()) : new mb.UrlSource(src(fileId));
          const input = new mb.Input({ source, formats: mb.ALL_FORMATS });
          inputs.push(input);
          return { input, video: await input.getPrimaryVideoTrack(), audio: await input.getPrimaryAudioTrack() };
        })();
        open.set(fileId, job);
      }
      return job;
    };
    try {
      // Check every clip can be decoded before starting.
      const bad: string[] = [];
      for (const c of plan.clips) {
        if (c.kind !== "video") continue;
        try {
          const f = await openFile(c.fileId);
          if (!f.video || !(await f.video.canDecode())) bad.push(c.name || "a clip");
        } catch { bad.push(c.name || "a clip"); }
      }
      if (bad.length) throw new Error(`${[...new Set(bad)].join(", ")} can't be read in this browser (often iPhone HEVC video). Try Safari or Chrome on a Mac, or swap that clip.`);
      await Promise.all(plan.clips.map((c, i) => (c.kind === "photo" ? this.waitReady(i, c) : null)));

      const output = new mb.Output({
        format: codecs.mp4 ? new mb.Mp4OutputFormat({ fastStart: "in-memory" }) : new mb.WebMOutputFormat(),
        target: new mb.BufferTarget(),
      });
      const videoSrc = new mb.CanvasSource(this.canvas, { codec: codecs.video, bitrate: 12e6, keyFrameInterval: 2 });
      output.addVideoTrack(videoSrc, { frameRate: FPS });
      const audioSrc = codecs.audio ? new mb.AudioBufferSource({ codec: codecs.audio, bitrate: 192e3 }) : null;
      if (audioSrc) output.addAudioTrack(audioSrc);
      await output.start();

      // Sound first (about 10% of the work): mix clip sound and music offline, exactly in sync.
      if (audioSrc) {
        const mixed = await this.mixAudio(openFile, dur);
        await audioSrc.add(mixed);
        audioSrc.close();
      }
      onProgress?.(0.08);

      // Pictures: walk through the edit one frame at a time.
      this.rendering = true;
      this.drewFrame = false;
      let n = 0;
      let off = 0;
      for (let i = 0; i < plan.clips.length && n < total; i++) {
        const c = plan.clips[i];
        const len = c.end - c.start;
        const last = i === plan.clips.length - 1;
        const endFrame = last ? total : Math.min(total, Math.round((off + len) * FPS));
        const frames: number[] = [];
        for (let k = n; k < endFrame; k++) frames.push(k);
        if (c.kind === "video") {
          const f = await openFile(c.fileId);
          const track = f.video!;
          const first = await track.getFirstTimestamp();
          const iw = track.displayWidth, ih = track.displayHeight;
          const s = Math.min(1, Math.max(W / iw, H / ih) * 1.1); // decode near output size (room for the slow zoom)
          const sink = new mb.CanvasSink(track, { width: Math.round(iw * s), height: Math.round(ih * s), fit: "fill", poolSize: 2 });
          const times = frames.map((k) => Math.max(first, Math.min(c.end, c.start + (k / FPS - off)) + first));
          let j = 0;
          for await (const wc of sink.canvasesAtTimestamps(times)) {
            const k = frames[j++];
            if (wc) this.offline = { img: wc.canvas, w: wc.canvas.width, h: wc.canvas.height };
            this.t = k / FPS;
            this.draw();
            await videoSrc.add(k / FPS, 1 / FPS);
            onProgress?.(0.08 + 0.9 * ((k + 1) / total));
          }
          // If the clip ran out early, hold its last frame for the rest of its slot.
          for (; j < frames.length; j++) {
            const k = frames[j];
            this.t = k / FPS;
            this.draw();
            await videoSrc.add(k / FPS, 1 / FPS);
          }
        } else {
          for (const k of frames) {
            this.t = k / FPS;
            this.draw();
            await videoSrc.add(k / FPS, 1 / FPS);
            onProgress?.(0.08 + 0.9 * ((k + 1) / total));
          }
        }
        n = endFrame;
        off += len;
      }
      videoSrc.close();
      await output.finalize();
      const buf = (output.target as import("mediabunny").BufferTarget).buffer!;
      const mime = codecs.mp4 ? "video/mp4" : "video/webm";
      onProgress?.(1);
      return { blob: new Blob([buf], { type: mime }), ext: codecs.mp4 ? "mp4" : "webm", mime };
    } finally {
      this.rendering = false;
      this.offline = null;
      for (const inp of inputs) try { inp.dispose(); } catch { /* ignore */ }
      this.seek(0);
    }
  }

  /** Mixes the clips' own sound and the music into one track, exactly as long as the video. */
  private async mixAudio(
    openFile: (id: string) => Promise<{ audio: import("mediabunny").InputAudioTrack | null }>,
    dur: number,
  ): Promise<AudioBuffer> {
    const plan = this.plan!;
    const rate = 48000;
    const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(dur * rate)), rate);
    const mb = await import("mediabunny");
    const a = plan.audio;
    if (a.original && a.originalVolume > 0) {
      const gain = ctx.createGain();
      gain.gain.value = a.originalVolume;
      gain.connect(ctx.destination);
      let off = 0;
      for (const c of plan.clips) {
        const len = c.end - c.start;
        if (c.kind === "video") {
          try {
            const f = await openFile(c.fileId);
            if (f.audio && (await f.audio.canDecode())) {
              const first = await f.audio.getFirstTimestamp();
              const sink = new mb.AudioBufferSink(f.audio);
              for await (const wb of sink.buffers(c.start + first, c.end + first)) {
                const at = wb.timestamp - first - c.start; // where this piece sits inside the clip
                const skip = Math.max(0, -at);
                const play = Math.min(wb.duration - skip, len - Math.max(0, at));
                if (play <= 0) continue;
                const node = ctx.createBufferSource();
                node.buffer = wb.buffer;
                node.connect(gain);
                node.start(off + Math.max(0, at), skip, play);
              }
            }
          } catch { /* clip without readable sound: leave it silent */ }
        }
        off += len;
      }
    }
    if (a.musicFileId && a.musicVolume > 0) {
      try {
        const data = await (await fetch(src(a.musicFileId))).arrayBuffer();
        const music = await ctx.decodeAudioData(data);
        const gain = ctx.createGain();
        gain.gain.value = a.musicVolume;
        gain.gain.setValueAtTime(a.musicVolume, Math.max(0, dur - 0.6));
        gain.gain.linearRampToValueAtTime(0, dur); // soft ending
        gain.connect(ctx.destination);
        const node = ctx.createBufferSource();
        node.buffer = music;
        node.connect(gain);
        node.start(0, Math.min(a.musicStart || 0, Math.max(0, music.duration - 0.1)));
      } catch { /* music couldn't be read: carry on without it */ }
    }
    return ctx.startRendering();
  }

  /** Older method: records the edit while it plays in real time. Used only when the browser can't encode frame by frame. */
  async exportLive(onProgress?: (f: number) => void): Promise<{ blob: Blob; ext: string; mime: string }> {
    if (!this.plan) throw new Error("Nothing to export");
    const a = this.ensureAudio();
    if (a.ctx.state === "suspended") await a.ctx.resume();
    const types = ['video/mp4;codecs="avc1.42E01F,mp4a.40.2"', "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"];
    const mime = types.find((t) => MediaRecorder.isTypeSupported(t)) || "";
    if (!mime) throw new Error("This browser can't export video. Try Chrome or Safari.");
    // Wait for the first clip to be ready.
    this.pause();
    this.seek(0);
    await this.waitReady(0);
    this.seek(0);
    // Capture a frame each time the editor draws one (steady, no skipped or doubled frames).
    const stream = this.canvas.captureStream(0);
    this.track = stream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
    if (!this.track?.requestFrame) { for (const tr of stream.getVideoTracks()) tr.stop(); stream.getVideoTracks().forEach((tr) => stream.removeTrack(tr)); const s2 = this.canvas.captureStream(30); s2.getVideoTracks().forEach((tr) => stream.addTrack(tr)); this.track = null; }
    for (const tr of a.rec.stream.getAudioTracks()) stream.addTrack(tr);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 14_000_000, audioBitsPerSecond: 192_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise<void>((res) => (rec.onstop = () => res()));
    const prevTime = this.onTime, prevEnd = this.onEnd;
    this.onTime = (t) => { prevTime?.(t); onProgress?.(t / this.duration); };
    const ended = new Promise<void>((res) => (this.onEnd = () => { prevEnd?.(); res(); }));
    rec.start(250);
    this.exporting = true;
    try {
      await this.play();
      // Safety net: never record much longer than the video itself.
      await Promise.race([ended, new Promise<void>((res) => setTimeout(() => { this.pause(); res(); }, (this.duration + 10) * 1000))]);
    } finally {
      this.exporting = false;
    }
    await new Promise((r) => setTimeout(r, 150));
    rec.stop();
    await done;
    for (const tr of stream.getVideoTracks()) tr.stop();
    this.track = null;
    this.onTime = prevTime;
    this.onEnd = prevEnd;
    const type = mime.split(";")[0];
    return { blob: new Blob(chunks, { type }), ext: type === "video/mp4" ? "mp4" : "webm", mime: type };
  }

  private waitReady(i: number, c?: Clip) {
    const clip = c || this.plan?.clips[i];
    const el = clip && this.els.get(this.key(clip));
    return new Promise<void>((res) => {
      const ok = () => (el instanceof HTMLVideoElement ? (el.readyState >= 3 && !el.seeking) || !!el.error : !el || (el.complete && el.naturalWidth > 0));
      const start = Date.now();
      const check = () => (ok() || Date.now() - start > 45000 ? res() : setTimeout(check, 150));
      check();
    });
  }

  hitText(px: number, py: number): string | null {
    for (let n = this.boxes.length - 1; n >= 0; n--) {
      const b = this.boxes[n];
      if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) return b.id;
    }
    return null;
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function isLight(hex: string) {
  const m = hex.replace("#", "");
  if (m.length < 6) return true;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 150;
}

/**
 * Grabs frames from a Drive video for the AI catalogue. Short videos (20 s or less) get 4 frames;
 * longer ones get one about every 4 seconds (up to 16), each with its time in seconds.
 */
export async function sampleFrames(fileId: string, opts: { sharp?: boolean } = {}): Promise<{ frames: string[]; times: number[]; duration?: number }> {
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.preload = "metadata";
  v.crossOrigin = "anonymous";
  v.src = src(fileId);
  await new Promise<void>((res, rej) => {
    v.onloadedmetadata = () => res();
    v.onerror = () => rej(new Error("This video can't be read in this browser"));
    setTimeout(() => rej(new Error("Timed out loading video")), 30000);
  });
  const duration = isFinite(v.duration) && v.duration > 0 ? v.duration : undefined;
  const dur = duration || 1;
  // Sharp mode (finished videos, to read fonts and on-screen text): bigger frames, more often.
  const count = opts.sharp ? Math.max(6, Math.min(12, Math.ceil(dur / 2.5))) : dur > 20 ? Math.min(16, Math.ceil(dur / 4)) : 4;
  const size = opts.sharp ? 720 : count > 4 ? 384 : 512;
  const c = document.createElement("canvas");
  const frames: string[] = [];
  const times: number[] = [];
  for (let k = 0; k < count; k++) {
    const t = dur * ((k + 0.5) / count);
    await new Promise<void>((res) => {
      const to = setTimeout(res, 12000);
      v.onseeked = () => { clearTimeout(to); res(); };
      v.currentTime = t;
    });
    const s = size / Math.max(v.videoWidth || size, v.videoHeight || size);
    c.width = Math.round((v.videoWidth || size) * s);
    c.height = Math.round((v.videoHeight || size) * s);
    c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
    frames.push(c.toDataURL("image/jpeg", opts.sharp ? 0.82 : 0.7));
    times.push(Math.round(t * 10) / 10);
  }
  v.removeAttribute("src");
  v.load();
  return { frames, times, duration };
}
