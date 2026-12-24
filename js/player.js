// VeloCut: pratonton (main video, muzik dan lapisan) dalam kanvas.
import { clipAt, clipDur, totalDur } from './model.js';
import { drawLayers, drawClip } from './render.js';
import { files, bitmaps } from './media.js';

const urls = new Map();
const urlOf = id => { if (!urls.has(id)) urls.set(id, URL.createObjectURL(files.get(id))); return urls.get(id); };
export function forgetUrl(id) { if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); } }

export class Player {
  constructor(canvas, host) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d');
    this.host = host; this.p = null; this.T = 0; this.playing = false;
    this.onTime = () => { }; this.onState = () => { }; this.selected = null; this.boxes = [];
    this.vids = [0, 1].map(() => this.mkMedia('video'));
    this.active = 0; this.music = new Map(); this.ovl = new Map(); this.actx = null;
    this.pendingSeek = null; this.seeking = false;
    this.loop = this.loop.bind(this);
  }
  mkMedia(tag) {
    const el = document.createElement(tag);
    el.playsInline = true; el.preload = 'auto'; el.crossOrigin = 'anonymous';
    el.setAttribute('playsinline', '');
    el.className = 'hidden-media';
    this.host.appendChild(el);
    el.addEventListener('seeked', () => { if (!this.playing) this.draw(); this.seeking = false; this.flushSeek(); });
    el.addEventListener('loadeddata', () => { if (!this.playing) this.draw(); });
    return el;
  }
  ensureAudio() {
    if (this.actx) { if (this.actx.state !== 'running') this.actx.resume(); return; }
    try {
      this.actx = new AudioContext();
      for (const el of this.vids) this.route(el);
      for (const el of this.music.values()) this.route(el);
      for (const el of this.ovl.values()) this.route(el);
    } catch (e) { console.warn('audio ctx', e); }
  }
  route(el) {
    if (!this.actx || el._gain) return;
    try {
      const src = this.actx.createMediaElementSource(el);
      const g = this.actx.createGain(); src.connect(g).connect(this.actx.destination); el._gain = g;
    } catch (e) { console.warn(e); }
  }
  setGain(el, v) {
    v = Math.max(0, v);
    if (el._gain) { el._gain.gain.value = v; el.volume = 1; } else el.volume = Math.min(1, v);
    el.muted = v === 0;
  }
  setProject(p) {
    this.p = p;
    const total = totalDur(p);
    if (this.T > total) this.T = total;
    // muzik: satu elemen audio bagi setiap item
    const keep = new Set(p.music.map(m => m.id));
    for (const [id, el] of this.music) if (!keep.has(id)) { el.pause(); el.remove(); this.music.delete(id); }
    for (const m of p.music) {
      if (!this.music.has(m.id) && files.has(m.media)) {
        const el = this.mkMedia('audio'); el.src = urlOf(m.media); this.route(el); this.music.set(m.id, el);
      }
    }
    // video atas video (overlay)
    const vk = new Set(p.layers.filter(l => l.kind === 'video').map(l => l.id));
    for (const [id, el] of this.ovl) if (!vk.has(id)) { el.pause(); el.remove(); this.ovl.delete(id); }
    for (const L of p.layers) {
      if (L.kind !== 'video' || !files.has(L.media)) continue;
      let el = this.ovl.get(L.id);
      if (!el) { el = this.mkMedia('video'); this.route(el); this.ovl.set(L.id, el); }
      if (el._media !== L.media) { el._media = L.media; el.src = urlOf(L.media); }
    }
    this.resize();
    if (!this.playing) this.seek(this.T, true);
  }
  syncOverlays(playing) {
    for (const L of this.p.layers) {
      if (L.kind !== 'video') continue;
      const el = this.ovl.get(L.id); if (!el) continue;
      const on = this.T >= L.start && this.T < L.end;
      if (!on) { if (!el.paused) el.pause(); continue; }
      const target = (L.in || 0) + (this.T - L.start);
      this.setGain(el, L.vol ?? 1);
      if (playing) {
        if (el.paused) { el.currentTime = target; el.play().catch(() => { }); }
        else if (Math.abs(el.currentTime - target) > 0.35) el.currentTime = target;
      } else { if (!el.paused) el.pause(); if (Math.abs(el.currentTime - target) > 0.04) el.currentTime = target; }
    }
  }
  resize() {
    if (!this.p) return;
    const box = this.canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const ar = this.p.w / this.p.h;
    let cw = box.width, ch = box.width / ar;
    if (ch > box.height) { ch = box.height; cw = ch * ar; }
    this.canvas.style.width = cw + 'px'; this.canvas.style.height = ch + 'px';
    const maxSide = 1280;
    let W = Math.round(cw * dpr), H = Math.round(ch * dpr);
    const s = Math.min(1, maxSide / Math.max(W, H)); W = Math.round(W * s); H = Math.round(H * s);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    this.draw();
  }
  get total() { return this.p ? totalDur(this.p) : 0; }

  // --- kedudukan ---
  seek(t, force = false) {
    if (!this.p) return;
    this.T = Math.max(0, Math.min(t, this.total));
    if (this.playing) { this.startAt(this.T); return; }
    this.pendingSeek = { t: this.T, force };
    this.flushSeek();
    this.onTime(this.T);
  }
  flushSeek() {
    if (!this.pendingSeek || this.seeking) return;
    const { t } = this.pendingSeek; this.pendingSeek = null;
    const c = clipAt(this.p, t);
    if (!c) { this.draw(); return; }
    const m = this.p.media[c.clip.media];
    if (m?.type === 'video' && files.has(m.id)) {
      const el = this.loadInto(this.active, m.id);
      const target = c.src;
      if (Math.abs(el.currentTime - target) > 0.01 || el.readyState < 2) {
        this.seeking = true; el.currentTime = target;
        clearTimeout(this._seekTimer); this._seekTimer = setTimeout(() => { this.seeking = false; this.flushSeek(); }, 1500);
      }
    }
    this.syncOverlays(false);
    this.draw();
  }
  loadInto(slot, mediaId) {
    const el = this.vids[slot];
    if (el._media !== mediaId) { el._media = mediaId; el.src = urlOf(mediaId); el.load(); }
    return el;
  }

  // --- main ---
  async play() {
    if (!this.p || !this.p.clips.length) return;
    this.ensureAudio();
    if (this.T >= this.total - 0.05) this.T = 0;
    this.playing = true; this.onState(true);
    await this.startAt(this.T);
    requestAnimationFrame(this.loop);
  }
  pause() {
    this.playing = false;
    for (const el of this.vids) el.pause();
    for (const el of this.music.values()) el.pause();
    for (const el of this.ovl.values()) el.pause();
    this.onState(false); this.draw(); this.onTime(this.T);
  }
  async startAt(t) {
    const c = clipAt(this.p, t); if (!c) return;
    this.cur = c.i;
    const m = this.p.media[c.clip.media];
    for (const el of this.vids) el.pause();
    this.clock = { perf: performance.now(), t };
    if (m?.type === 'video' && files.has(m.id)) {
      const el = this.loadInto(this.active, m.id);
      el.playbackRate = c.clip.speed || 1;
      el.preservesPitch = true;
      this.setGain(el, this.clipGain(c.clip, t - c.start, c.end - c.start));
      if (Math.abs(el.currentTime - c.src) > 0.05) el.currentTime = c.src;
      try { await el.play(); } catch (e) { console.warn(e); }
    }
    this.preloadNext(c.i);
  }
  preloadNext(i) {
    const n = this.p.clips[i + 1];
    if (!n) return;
    const m = this.p.media[n.media];
    if (m?.type !== 'video' || !files.has(m.id)) return;
    const other = 1 - this.active;
    if (this.vids[this.active]._media === m.id) return; // fail sama, guna elemen yang sama
    const el = this.loadInto(other, m.id);
    if (Math.abs(el.currentTime - n.in) > 0.05) el.currentTime = n.in;
  }
  loop() {
    if (!this.playing) return;
    const c0 = this.p.clips[this.cur];
    const c = clipAt(this.p, this.T);
    const starts = this.p.clips.reduce((a, cl, i) => (a.push(i ? a[i - 1] + clipDur(this.p.clips[i - 1]) : 0), a), []);
    const st = starts[this.cur] ?? 0;
    const m = c0 ? this.p.media[c0.media] : null;
    let T;
    if (m?.type === 'video' && files.has(m.id)) {
      const el = this.vids[this.active];
      T = st + (el.currentTime - c0.in) / (c0.speed || 1);
      if (el.currentTime >= c0.out - 0.03 || el.ended) T = st + clipDur(c0);
      else T = Math.max(st, T);
    } else {
      T = this.clock.t + (performance.now() - this.clock.perf) / 1000;
    }
    this.T = T;
    const end = st + (c0 ? clipDur(c0) : 0);
    if (T >= this.total - 0.001) { this.T = this.total; this.pause(); return; }
    if (T >= end - 0.001 && this.cur < this.p.clips.length - 1) {
      // tukar ke klip seterusnya
      const next = this.p.clips[this.cur + 1];
      const nm = this.p.media[next.media];
      if (nm?.type === 'video' && this.vids[1 - this.active]._media === nm.id && this.vids[this.active]._media !== nm.id) this.active = 1 - this.active;
      this.startAt(end + 0.0001);
    }
    if (m?.type === 'video') { const d = clipDur(c0); this.setGain(this.vids[this.active], this.clipGain(c0, this.T - st, d)); }
    this.syncMusic(true);
    this.syncOverlays(true);
    this.draw();
    this.onTime(this.T);
    requestAnimationFrame(this.loop);
  }
  clipGain(c, rel, len) {
    let g = c.vol ?? 1;
    if (c.fadeIn) g *= Math.max(0, Math.min(1, rel / 1));
    if (c.fadeOut) g *= Math.max(0, Math.min(1, (len - rel) / 1));
    return g;
  }
  mediaOf(L) {
    if (L.kind === 'image') { const b = bitmaps.get(L.media); return b ? { src: b, w: b.width, h: b.height, rot: 0 } : null; }
    if (L.kind === 'video') { const el = this.ovl.get(L.id); return el && el.readyState >= 2 && el.videoWidth ? { src: el, w: el.videoWidth, h: el.videoHeight, rot: 0 } : null; }
    return null;
  }
  syncMusic(playing) {
    for (const mu of this.p.music) {
      const el = this.music.get(mu.id); if (!el) continue;
      const len = mu.out - mu.in;
      const rel = this.T - mu.start;
      const on = playing && rel >= 0 && rel < len;
      if (!on) { if (!el.paused) el.pause(); continue; }
      const target = mu.in + rel;
      let g = mu.vol ?? 1;
      if (mu.fadeIn) g *= Math.min(1, rel / 1.5);
      if (mu.fadeOut) g *= Math.min(1, (len - rel) / 1.5);
      this.setGain(el, g);
      if (el.paused) { el.currentTime = target; el.play().catch(() => { }); }
      else if (Math.abs(el.currentTime - target) > 0.35) el.currentTime = target;
    }
  }
  draw() {
    const { ctx, canvas: cv, p } = this;
    const W = cv.width, H = cv.height;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    if (!p) return;
    const c = clipAt(p, this.T);
    if (c) {
      const m = p.media[c.clip.media];
      if (m?.type === 'video') {
        const el = this.vids[this.active];
        const prog = (this.T - c.start) / Math.max(0.001, c.end - c.start);
        if (el._media === m.id && el.readyState >= 2 && el.videoWidth) drawClip(ctx, W, H, el, el.videoWidth, el.videoHeight, 0, c.clip.tf, prog);
      } else if (m?.type === 'image') {
        const b = bitmaps.get(m.id); if (b) drawClip(ctx, W, H, b, b.width, b.height, 0, c.clip.tf, (this.T - c.start) / Math.max(0.001, c.end - c.start));
      }
    }
    this.boxes = drawLayers(ctx, W, H, p, this.T, L => this.mediaOf(L), this.total);
    const sel = this.selected && this.boxes.find(b => b.id === this.selected);
    if (sel && sel.id !== 'subs') {
      ctx.save(); ctx.strokeStyle = '#5aa2ff'; ctx.lineWidth = Math.max(2, W / 270);
      ctx.setLineDash([W / 60, W / 90]); ctx.strokeRect(sel.x, sel.y, sel.w, sel.h); ctx.restore();
    }
  }
}
