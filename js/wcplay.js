// VeloCut: main video dalam pratonton terus dengan penyahkod telefon (WebCodecs, melalui Mediabunny),
// bukan elemen <video> tersembunyi. Cara ini sama seperti semasa simpan video, jadi gambar dan bunyi
// keluar walaupun Chrome Android tidak mahu memainkan <video> yang tidak kelihatan.
import { Input, BlobSource, ALL_FORMATS, CanvasSink, AudioBufferSink } from 'mediabunny';
import { files } from './media.js';

const srcs = new Map(); // media id -> Promise<{input, canvas, audio, first}>
const MAX_SIDE = 1280;

export function dropSource(id) {
  const p = srcs.get(id); if (!p) return;
  srcs.delete(id);
  p.then(s => s?.input?.dispose?.()).catch(() => { });
}

function source(m) {
  if (!srcs.has(m.id)) {
    srcs.set(m.id, (async () => {
      const input = new Input({ source: new BlobSource(files.get(m.id)), formats: ALL_FORMATS });
      const v = m.type === 'audio' ? null : await input.getPrimaryVideoTrack();
      const a = await input.getPrimaryAudioTrack();
      let video = null, audio = null;
      if (v) {
        const w = await v.getDisplayWidth(), h = await v.getDisplayHeight();
        const k = Math.min(1, MAX_SIDE / Math.max(w, h));
        video = { track: v, w: Math.max(2, Math.round(w * k)), h: Math.max(2, Math.round(h * k)) };
      }
      if (a && (await a.canDecode().catch(() => false))) audio = new AudioBufferSink(a);
      return { input, video, audio, first: m.first || 0 };
    })());
    srcs.get(m.id).catch(() => srcs.delete(m.id));
  }
  return srcs.get(m.id);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()));

// Satu aliran: klip utama, atau satu lapisan video.
export class Stream {
  constructor(getCtx, onFrame) {
    this.getCtx = getCtx;       // () => AudioContext | null
    this.onFrame = onFrame;     // dipanggil bila gambar baru sedia (semasa berhenti)
    this.media = null;          // id media bagi gambar semasa
    this.frame = null;          // {canvas, timestamp}
    this.running = false; this.ended = false;
    this.token = 0; this.gain = null; this.vol = 1;
    this.nodes = new Set();
    this.want = null; this.busy = false; // permintaan gambar semasa berhenti
    this.sinks = new Map(); // media id -> CanvasSink (setiap aliran ada kolam kanvas sendiri)
  }
  sink(m, s) {
    if (!s.video) return null;
    let k = this.sinks.get(m.id);
    if (!k || k.src !== s) { k = { src: s, sink: new CanvasSink(s.video.track, { width: s.video.w, height: s.video.h, fit: 'fill', poolSize: 4 }) }; this.sinks.set(m.id, k); }
    return k.sink;
  }
  setGain(v) {
    this.vol = Math.max(0, v);
    if (this.gain) this.gain.gain.value = this.vol;
  }
  ensureGain() {
    const ctx = this.getCtx(); if (!ctx) return null;
    if (!this.gain || this.gain.context !== ctx) { this.gain = ctx.createGain(); this.gain.connect(ctx.destination); }
    this.gain.gain.value = this.vol;
    return this.gain;
  }
  // jam: ikut jam bunyi bila ada (supaya gambar dan bunyi seiring), jika tiada guna jam biasa
  clockNow() { return this.useCtx ? this.getCtx().currentTime : performance.now() / 1000; }
  // masa sumber (saat dalam klip, tanpa 'first') sekarang
  time() {
    if (!this.running) return this.t0;
    const d = (this.clockNow() - this.c0) * this.rate;
    return this.t0 + Math.max(0, d);
  }

  // --- semasa berhenti: tunjuk satu gambar pada masa t ---
  show(m, t) {
    this.want = { m, t };
    if (!this.busy) this.pumpShow();
  }
  hasFrameAt(m, t) {
    return this.media === m.id && this.frame && Math.abs(this.frame.t - t) < 0.02;
  }
  async pumpShow() {
    this.busy = true;
    try {
      while (this.want && !this.running) {
        const { m, t } = this.want; this.want = null;
        const s = await source(m);
        const sk = this.sink(m, s);
        if (!sk) continue;
        const tok = this.token;
        const r = await sk.getCanvas(s.first + t);
        if (this.running || tok !== this.token) break;
        if (r) { this.media = m.id; this.frame = { canvas: r.canvas, timestamp: r.timestamp, t }; this.onFrame?.(); }
      }
    } catch (e) { console.warn('pratonton gambar', e); }
    finally { this.busy = false; if (this.want && !this.running) this.pumpShow(); }
  }

  // --- main ---
  async start(m, t, rate = 1, audioOnly = false) {
    this.stop();
    const tok = ++this.token;
    this.running = true; this.ended = false;
    this.rate = rate; this.t0 = t; this.c0 = Infinity;
    const s = await source(m);
    if (tok !== this.token) return;
    const ctx = this.getCtx();
    this.useCtx = !!(ctx && ctx.state === 'running');
    // mula sedikit ke depan supaya bunyi pertama sempat dijadualkan
    this.c0 = this.clockNow() + (this.useCtx ? 0.12 : 0);
    if (s.video && !audioOnly) this.runVideo(s, m, tok);
    else this.media = null;
    if (s.audio && this.useCtx) this.runAudio(s, tok, ctx);
  }
  stop() {
    this.token++;
    this.running = false;
    for (const n of this.nodes) { try { n.stop(); } catch { } try { n.disconnect(); } catch { } }
    this.nodes.clear();
  }
  async runVideo(s, m, tok) {
    const it = this.sink(m, s).canvases(s.first + this.t0);
    try {
      let a = (await it.next()).value || null;
      if (tok !== this.token) return;
      if (a) { this.media = m.id; this.frame = { canvas: a.canvas, timestamp: a.timestamp, t: a.timestamp - s.first }; }
      let b = a ? ((await it.next()).value || null) : null;
      while (tok === this.token) {
        if (!b) { // habis fail
          if (this.time() + s.first >= (a ? a.timestamp + (a.duration || 0.04) : 0)) { this.ended = true; break; }
          await nextFrame(); continue;
        }
        const now = this.time() + s.first;
        if (b.timestamp <= now) {
          a = b; this.frame = { canvas: a.canvas, timestamp: a.timestamp, t: a.timestamp - s.first };
          b = (await it.next()).value || null;
          continue;
        }
        await nextFrame();
      }
    } catch (e) { console.warn('pratonton video', e); }
    finally { it.return?.().catch?.(() => { }); }
  }
  async runAudio(s, tok, ctx) {
    const g = this.ensureGain();
    const it = s.audio.buffers(s.first + this.t0);
    try {
      for (; ;) {
        const r = await it.next();
        if (r.done || tok !== this.token) break;
        const { buffer, timestamp } = r.value;
        const when = this.c0 + (timestamp - s.first - this.t0) / this.rate;
        const node = ctx.createBufferSource();
        node.buffer = buffer; node.playbackRate.value = this.rate;
        node.connect(g);
        const now = ctx.currentTime;
        if (when >= now) node.start(when);
        else {
          const off = (now - when) * this.rate;
          if (off >= buffer.duration) { node.disconnect(); continue; }
          node.start(now, off);
        }
        this.nodes.add(node); this.played = (this.played || 0) + 1;
        node.onended = () => { this.nodes.delete(node); try { node.disconnect(); } catch { } };
        // jangan baca terlalu jauh ke depan
        while (tok === this.token && when - ctx.currentTime > 1.5) await sleep(120);
      }
    } catch (e) { console.warn('pratonton bunyi', e); }
    finally { it.return?.().catch?.(() => { }); }
  }
}
