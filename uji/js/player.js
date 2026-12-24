// VeloCut: pratonton (main video, muzik dan lapisan) dalam kanvas.
import { clipAt, clipDur, totalDur } from './model.js';
import { drawLayers, drawClip } from './render.js';
import { files, bitmaps } from './media.js';
import { Stream, dropSource } from './wcplay.js';

export function forgetUrl(id) { dropSource(id); }

export class Player {
  constructor(canvas, host) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d');
    this.p = null; this.T = 0; this.playing = false;
    this.onTime = () => { }; this.onState = () => { }; this.selected = null; this.boxes = [];
    // klip utama dan lapisan video dimainkan dengan penyahkod telefon (lihat wcplay.js)
    this.main = this.mkStream();
    this.music = new Map(); this.ovl = new Map(); this.actx = null;
    this.pendingSeek = null; this.seeking = false;
    this.loop = this.loop.bind(this);
  }
  mkStream() {
    return new Stream(() => this.actx, () => { if (!this.playing) this.draw(); });
  }
  ensureAudio() {
    if (this.actx) { return this.actx.state !== 'running' ? this.actx.resume() : null; }
    try {
      this.actx = new AudioContext();
      return this.actx.state !== 'running' ? this.actx.resume() : null;
    } catch (e) { console.warn('audio ctx', e); }
  }
  setProject(p) {
    this.p = p;
    const total = totalDur(p);
    if (this.T > total) this.T = total;
    // muzik: satu elemen audio bagi setiap item
    const keep = new Set(p.music.map(m => m.id));
    for (const [id, st] of this.music) if (!keep.has(id)) { st.stop(); this.music.delete(id); }
    for (const m of p.music) {
      if (!this.music.has(m.id) && files.has(m.media)) this.music.set(m.id, this.mkStream());
    }
    // video atas video (overlay)
    const vk = new Set(p.layers.filter(l => l.kind === 'video').map(l => l.id));
    for (const [id, st] of this.ovl) if (!vk.has(id)) { st.stop(); this.ovl.delete(id); }
    for (const L of p.layers) {
      if (L.kind !== 'video' || !files.has(L.media)) continue;
      if (!this.ovl.has(L.id)) this.ovl.set(L.id, this.mkStream());
    }
    this.resize();
    if (!this.playing) this.seek(this.T, true);
  }
  syncOverlays(playing) {
    for (const L of this.p.layers) {
      if (L.kind !== 'video') continue;
      const st = this.ovl.get(L.id); if (!st) continue;
      const m = this.p.media[L.media]; if (!m) continue;
      const on = this.T >= L.start && this.T < L.end;
      if (!on) { if (st.running) st.stop(); continue; }
      const target = (L.in || 0) + (this.T - L.start);
      st.setGain(L.vol ?? 1);
      if (playing) {
        if (!st.running || Math.abs(st.time() - target) > 0.35) st.start(m, target, 1);
      } else {
        if (st.running) st.stop();
        if (!st.hasFrameAt(m, target)) st.show(m, target);
      }
    }
  }
  resize() {
    if (!this.p) return;
    const box = this.canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const ar = this.p.w / this.p.h;
    // Bila helaian terbuka, muatkan video dalam ruang di atas helaian supaya hasil nampak
    let availH = box.height;
    if (this.limitBottom != null) availH = Math.max(90, Math.min(box.height, this.limitBottom - box.top - 6));
    let cw = box.width, ch = box.width / ar;
    if (ch > availH) { ch = availH; cw = ch * ar; }
    this.canvas.style.width = cw + 'px'; this.canvas.style.height = ch + 'px';
    this.canvas.style.marginTop = this.limitBottom != null ? Math.max(0, (availH - ch) / 2) + 'px' : '';
    this.canvas.parentElement.classList.toggle('sheet-fit', this.limitBottom != null);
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
      this.main.stop();
      if (!this.main.hasFrameAt(m, c.src)) this.main.show(m, c.src);
    }
    this.syncOverlays(false);
    this.draw();
  }

  // --- main ---
  async play() {
    if (!this.p || !this.p.clips.length) return;
    const r = this.ensureAudio();
    // tunggu jam bunyi hidup (sekejap sahaja), supaya gambar dan bunyi seiring
    if (r) await Promise.race([r.catch(() => { }), new Promise(z => setTimeout(z, 600))]);
    if (this.T >= this.total - 0.05) this.T = 0;
    this.playing = true; this.onState(true);
    await this.startAt(this.T);
    requestAnimationFrame(this.loop);
  }
  pause() {
    this.playing = false;
    this.main.stop();
    for (const st of this.music.values()) st.stop();
    for (const st of this.ovl.values()) st.stop();
    this.onState(false); this.draw(); this.onTime(this.T);
  }
  async startAt(t) {
    const c = clipAt(this.p, t); if (!c) return;
    this.cur = c.i;
    const m = this.p.media[c.clip.media];
    this.main.stop();
    this.clock = { perf: performance.now(), t };
    if (m?.type === 'video' && files.has(m.id)) {
      this.main.setGain(this.clipGain(c.clip, t - c.start, c.end - c.start));
      await this.main.start(m, c.src, c.clip.speed || 1);
    }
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
      const src = this.main.time();
      T = st + (src - c0.in) / (c0.speed || 1);
      if (src >= c0.out - 0.03 || this.main.ended) T = st + clipDur(c0);
      else T = Math.max(st, T);
    } else {
      T = this.clock.t + (performance.now() - this.clock.perf) / 1000;
    }
    this.T = T;
    const end = st + (c0 ? clipDur(c0) : 0);
    if (T >= this.total - 0.001) { this.T = this.total; this.pause(); return; }
    if (T >= end - 0.001 && this.cur < this.p.clips.length - 1) {
      // tukar ke klip seterusnya
      this.startAt(end + 0.0001);
    }
    if (m?.type === 'video') { const d = clipDur(c0); this.main.setGain(this.clipGain(c0, this.T - st, d)); }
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
    if (L.kind === 'video') { const st = this.ovl.get(L.id); const f = st && st.media === L.media && st.frame; return f ? { src: f.canvas, w: f.canvas.width, h: f.canvas.height, rot: 0 } : null; }
    return null;
  }
  syncMusic(playing) {
    for (const mu of this.p.music) {
      const st = this.music.get(mu.id); const md = this.p.media[mu.media];
      if (!st || !md) continue;
      const len = mu.out - mu.in;
      const rel = this.T - mu.start;
      const on = playing && rel >= 0 && rel < len;
      if (!on) { if (st.running) st.stop(); continue; }
      const target = mu.in + rel;
      let g = mu.vol ?? 1;
      if (mu.fadeIn) g *= Math.min(1, rel / 1.5);
      if (mu.fadeOut) g *= Math.min(1, (len - rel) / 1.5);
      st.setGain(g);
      if (!st.running || Math.abs(st.time() - target) > 0.35) st.start(md, target, 1, true);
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
        const f = this.main.media === m.id && this.main.frame;
        const prog = (this.T - c.start) / Math.max(0.001, c.end - c.start);
        if (f) drawClip(ctx, W, H, f.canvas, f.canvas.width, f.canvas.height, 0, c.clip.tf, prog);
      } else if (m?.type === 'image') {
        const b = bitmaps.get(m.id); if (b) drawClip(ctx, W, H, b, b.width, b.height, 0, c.clip.tf, (this.T - c.start) / Math.max(0.001, c.end - c.start));
      }
    }
    this.boxes = drawLayers(ctx, W, H, p, this.T, L => this.mediaOf(L), this.total, { subSample: this.subSample });
    const sel = this.selected && this.boxes.find(b => b.id === this.selected);
    if (sel) {
      // kotak pilihan dengan pemegang di bucu (tidak masuk dalam video yang disimpan)
      ctx.save();
      if (sel.rot) { ctx.translate(sel.cx, sel.cy); ctx.rotate(sel.rot * Math.PI / 180); ctx.translate(-sel.cx, -sel.cy); }
      const lw = Math.max(2, W / 240), x = sel.x, y = sel.y, w = sel.w, h = sel.h;
      ctx.lineWidth = lw * 2.2; ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.strokeRect(x, y, w, h);
      ctx.lineWidth = lw; ctx.strokeStyle = '#fff'; ctx.strokeRect(x, y, w, h);
      const r = Math.max(5, W / 70);
      for (const [hx, hy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) {
        ctx.beginPath(); ctx.arc(hx, hy, r, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
        ctx.lineWidth = lw; ctx.strokeStyle = '#2f7cf6'; ctx.stroke();
      }
      ctx.restore();
    }
  }
}
