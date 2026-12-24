// VeloCut: simpan video. Semua proses berlaku dalam telefon (WebCodecs + Mediabunny).
import {
  Input, BlobSource, ALL_FORMATS, VideoSampleSink, AudioSampleSink, EncodedPacketSink,
  Output, Mp4OutputFormat, StreamTarget, BufferTarget, CanvasSource, AudioSampleSource, AudioSample,
  EncodedAudioPacketSource, EncodedPacket, canEncodeAudio, canEncodeVideo,
} from 'mediabunny';
import { clipDur, totalDur } from './model.js';
import { drawLayers, drawClip } from './render.js';
import { files, bitmaps } from './media.js';

const OUT_NAME = 'velocut-hasil.mp4';

export async function prepareAac() {
  if (await canEncodeAudio('aac')) return 'aac';
  try {
    const mod = await import('mediabunny-aac');
    mod.registerAacEncoder();
    if (await canEncodeAudio('aac')) return 'aac';
  } catch (e) { console.warn('aac wasm', e); }
  if (await canEncodeAudio('opus')) return 'opus';
  return null;
}

export async function checkSupport(W, H, fps) {
  if (typeof VideoEncoder === 'undefined') return 'Pelayar ini tidak menyokong WebCodecs. Guna Chrome versi terkini.';
  const ok = await canEncodeVideo('avc', { width: W, height: H, bitrate: 6e6 });
  if (!ok) return `Telefon ini tidak dapat menyimpan video ${W}x${H}. Cuba 720p.`;
  return null;
}

export async function storageInfo() {
  try { const e = await navigator.storage.estimate(); return { free: e.quota - e.usage, quota: e.quota }; }
  catch { return null; }
}

async function openTarget() {
  try {
    const root = await navigator.storage.getDirectory();
    try { await root.removeEntry(OUT_NAME); } catch { }
    const fh = await root.getFileHandle(OUT_NAME, { create: true });
    const writable = await fh.createWritable();
    return { target: new StreamTarget(writable, { chunked: true, chunkSize: 8 * 2 ** 20 }), fh, kind: 'opfs' };
  } catch (e) {
    console.warn('OPFS tiada, guna memori', e);
    return { target: new BufferTarget(), kind: 'mem' };
  }
}

export async function clearOutput() {
  try { const root = await navigator.storage.getDirectory(); await root.removeEntry(OUT_NAME); } catch { }
}

// ---------------- audio ----------------
// Baca audio dari satu fail antara a..b (saat, masa dalam fail) -> stereo Float32 pada kadar SR.
class TrackReader {
  constructor(track, a, b, SR) {
    this.SR = SR; this.a = a; this.b = b;
    this.rate = track.sampleRate || SR;
    this.it = new AudioSampleSink(track).samples(a, b);
    this.chunks = []; this.ci = 0; this.co = 0; // baris gilir (input pada kadar asal)
    this.inPos = 0; // kedudukan bingkai input (dari a) yang sudah dimasukkan
    this.done = false; this.frac = 0; this.prev = [0, 0];
    this.step = this.rate / SR;
  }
  async fill(minFrames) {
    while (!this.done && this.available() < minFrames) {
      const r = await this.it.next();
      if (r.done) { this.done = true; break; }
      const s = r.value;
      const n = s.numberOfFrames, ch = s.numberOfChannels;
      const L = new Float32Array(n), R = new Float32Array(n);
      s.copyTo(L, { planeIndex: 0, format: 'f32-planar' });
      if (ch > 1) s.copyTo(R, { planeIndex: 1, format: 'f32-planar' }); else R.set(L);
      // jajarkan dengan masa sebenar (buang awal, isi senyap jika ada jurang)
      const startF = Math.round((s.timestamp - this.a) * this.rate);
      s.close();
      let off = 0;
      if (startF < this.inPos) off = Math.min(n, this.inPos - startF);
      else if (startF > this.inPos) {
        const gap = Math.min(startF - this.inPos, this.rate * 5);
        this.push(new Float32Array(gap), new Float32Array(gap));
      }
      if (off < n) this.push(L.subarray(off), R.subarray(off));
    }
  }
  push(L, R) { this.chunks.push([L, R]); this.inPos += L.length; }
  async dispose() { try { await this.it.return?.(); } catch { } }
  available() { let a = -this.co; for (let i = this.ci; i < this.chunks.length; i++) a += this.chunks[i][0].length; return a; }
  take(n) { // ambil n bingkai input (kadar asal), pad senyap jika habis
    const L = new Float32Array(n), R = new Float32Array(n); let o = 0;
    while (o < n && this.ci < this.chunks.length) {
      const [cl, cr] = this.chunks[this.ci];
      const k = Math.min(n - o, cl.length - this.co);
      L.set(cl.subarray(this.co, this.co + k), o); R.set(cr.subarray(this.co, this.co + k), o);
      o += k; this.co += k;
      if (this.co >= cl.length) { this.ci++; this.co = 0; }
    }
    if (this.ci > 64) { this.chunks.splice(0, this.ci); this.ci = 0; }
    return [L, R];
  }
  // bingkai keluaran pada kadar SR (dengan tukar kadar jika perlu)
  async read(n) {
    if (this.rate === this.SR) { await this.fill(n); return this.take(n); }
    const need = Math.ceil((n + 2) * this.step) + 4;
    await this.fill(need);
    const base = this.frac, cnt = Math.floor(base + n * this.step);
    const [iL, iR] = this.take(cnt);
    const L = new Float32Array(n), R = new Float32Array(n);
    const gL = i => (i < 0 ? this.prev[0] : (i < cnt ? iL[i] : (cnt ? iL[cnt - 1] : 0)));
    const gR = i => (i < 0 ? this.prev[1] : (i < cnt ? iR[i] : (cnt ? iR[cnt - 1] : 0)));
    for (let j = 0; j < n; j++) {
      const x = base + j * this.step - 1; // -1: sampel sebelumnya disimpan dalam prev
      const i0 = Math.floor(x), f = x - i0;
      L[j] = gL(i0) + (gL(i0 + 1) - gL(i0)) * f;
      R[j] = gR(i0) + (gR(i0 + 1) - gR(i0)) * f;
    }
    if (cnt) this.prev = [iL[cnt - 1], iR[cnt - 1]];
    this.frac = base + n * this.step - cnt;
    return [L, R];
  }
}

// WSOLA: ubah laju tanpa ubah nada suara.
class Stretcher {
  constructor(src, speed, SR) {
    this.src = src; this.speed = speed;
    this.N = Math.round(SR * 0.04) & ~1; this.Hs = this.N / 2; this.Ha = this.Hs * speed;
    this.D = Math.round(SR * 0.012);
    this.win = new Float32Array(this.N).map((_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / this.N));
    this.inL = new Float32Array(0); this.inR = new Float32Array(0); this.inBase = 0; // input tersimpan dari inBase
    this.k = 0; this.prevX = 0;
    this.olaL = new Float32Array(this.N); this.olaR = new Float32Array(this.N);
    this.outQ = []; this.outQi = 0; this.outQo = 0;
    this.first = true;
  }
  async ensureInput(upto) {
    const have = this.inBase + this.inL.length;
    if (upto <= have) return;
    const n = Math.max(upto - have, 8192);
    const [L, R] = await this.src.read(n);
    const keepFrom = Math.max(0, Math.floor(this.prevX) - this.D * 2 - this.N) - this.inBase;
    const cut = Math.max(0, Math.min(keepFrom, this.inL.length));
    const nl = new Float32Array(this.inL.length - cut + n), nr = new Float32Array(nl.length);
    nl.set(this.inL.subarray(cut)); nl.set(L, this.inL.length - cut);
    nr.set(this.inR.subarray(cut)); nr.set(R, this.inR.length - cut);
    this.inL = nl; this.inR = nr; this.inBase += cut;
  }
  async dispose() { await this.src.dispose?.(); }
  at(arr, pos) { const i = pos - this.inBase; return i >= 0 && i < arr.length ? arr[i] : 0; }
  async frame() {
    const N = this.N, D = this.D;
    const nominal = Math.round(this.k * this.Ha);
    await this.ensureInput(nominal + D + N + 2);
    let x = nominal;
    if (!this.first) {
      // cari kedudukan paling serupa dengan sambungan semula jadi
      const nat = this.prevX + this.Hs;
      const lo = Math.max(this.inBase, nominal - D), hi = nominal + D;
      const dec = 8, M = Math.floor(N / dec);
      const ref = new Float32Array(M);
      for (let i = 0; i < M; i++) ref[i] = this.at(this.inL, nat + i * dec) + this.at(this.inR, nat + i * dec);
      let best = -Infinity, bx = nominal;
      for (let c = lo; c <= hi; c += dec) {
        let s = 0, e = 1e-9;
        for (let i = 0; i < M; i++) { const v = this.at(this.inL, c + i * dec) + this.at(this.inR, c + i * dec); s += v * ref[i]; e += v * v; }
        const sc = s / Math.sqrt(e);
        if (sc > best) { best = sc; bx = c; }
      }
      best = -Infinity; let fx = bx;
      for (let c = Math.max(lo, bx - dec); c <= Math.min(hi, bx + dec); c += 1) {
        let s = 0, e = 1e-9;
        for (let i = 0; i < M; i++) { const v = this.at(this.inL, c + i * dec) + this.at(this.inR, c + i * dec); s += v * ref[i]; e += v * v; }
        const sc = s / Math.sqrt(e);
        if (sc > best) { best = sc; fx = c; }
      }
      x = fx;
    }
    this.first = false;
    this.prevX = x;
    // tindih-tambah
    const oL = this.olaL, oR = this.olaR, w = this.win;
    for (let i = 0; i < N; i++) { oL[i] += this.at(this.inL, x + i) * w[i]; oR[i] += this.at(this.inR, x + i) * w[i]; }
    const outL = oL.slice(0, this.Hs), outR = oR.slice(0, this.Hs);
    oL.copyWithin(0, this.Hs); oL.fill(0, N - this.Hs); oR.copyWithin(0, this.Hs); oR.fill(0, N - this.Hs);
    this.k++;
    return [outL, outR];
  }
  async read(n) {
    const L = new Float32Array(n), R = new Float32Array(n); let o = 0;
    while (o < n) {
      if (this.outQi >= this.outQ.length) { this.outQ = [await this.frame()]; this.outQi = 0; this.outQo = 0; }
      const [cl, cr] = this.outQ[this.outQi];
      const k = Math.min(n - o, cl.length - this.outQo);
      L.set(cl.subarray(this.outQo, this.outQo + k), o); R.set(cr.subarray(this.outQo, this.outQo + k), o);
      o += k; this.outQo += k; if (this.outQo >= cl.length) { this.outQi++; this.outQo = 0; }
    }
    return [L, R];
  }
}

class Silence { async read(n) { return [new Float32Array(n), new Float32Array(n)]; } async dispose() { } }

async function audioTrackOf(mediaId, inputs) {
  if (!inputs.has(mediaId)) inputs.set(mediaId, new Input({ source: new BlobSource(files.get(mediaId)), formats: ALL_FORMATS }));
  const t = await inputs.get(mediaId).getPrimaryAudioTrack();
  return t && (await t.canDecode()) ? t : null;
}

class Mixer {
  constructor(p, SR, inputs) {
    this.p = p; this.SR = SR; this.inputs = inputs;
    this.total = Math.round(totalDur(p) * SR); this.pos = 0;
    // sempadan klip dalam bingkai audio
    this.bounds = []; let t = 0;
    for (const c of p.clips) { const a = Math.round(t * SR); t += clipDur(c); this.bounds.push([a, Math.round(t * SR)]); }
    this.ci = -1; this.cur = null; this.music = new Map();
    this.items = [...p.music, ...audioOverlays(p)];
  }
  async clipReader(i) {
    const c = this.p.clips[i], m = this.p.media[c.media];
    if (m.type !== 'video' || !m.hasAudio || (c.vol ?? 1) <= 0) return new Silence();
    const tr = await audioTrackOf(m.id, this.inputs);
    if (!tr) return new Silence();
    let r = new TrackReader(tr, m.first + c.in, m.first + c.out + 0.25, this.SR);
    if (Math.abs((c.speed || 1) - 1) > 1e-3) r = new Stretcher(r, c.speed, this.SR);
    return r;
  }
  async block(n) {
    const L = new Float32Array(n), R = new Float32Array(n);
    // trek utama
    let o = 0;
    while (o < n) {
      const at = this.pos + o;
      let i = this.ci;
      if (i < 0 || at >= this.bounds[i][1]) {
        i = this.bounds.findIndex(b => at >= b[0] && at < b[1]);
        if (i < 0) break;
        await this.cur?.dispose?.();
        this.ci = i; this.cur = await this.clipReader(i);
      }
      const k = Math.min(n - o, this.bounds[i][1] - at);
      const [a, b] = await this.cur.read(k);
      const cl = this.p.clips[i], g = cl.vol ?? 1;
      const b0 = this.bounds[i][0], blen = this.bounds[i][1] - b0, fd = this.SR;
      for (let j = 0; j < k; j++) {
        let gg = g;
        if (cl.fadeIn || cl.fadeOut) { const rel = at + j - b0; if (cl.fadeIn && rel < fd) gg *= rel / fd; if (cl.fadeOut && blen - rel < fd) gg *= (blen - rel) / fd; }
        L[o + j] += a[j] * gg; R[o + j] += b[j] * gg;
      }
      o += k;
    }
    // muzik dan bunyi video atas video
    for (const mu of this.items) {
      const m = this.p.media[mu.media];
      const s0 = Math.round(mu.start * this.SR), len = Math.round((mu.out - mu.in) * this.SR), s1 = s0 + len;
      const a = Math.max(this.pos, s0), b = Math.min(this.pos + n, s1);
      if (b <= a) continue;
      let rd = this.music.get(mu.id);
      if (!rd) {
        const tr = await audioTrackOf(m.id, this.inputs);
        rd = tr ? new TrackReader(tr, (m.first || 0) + mu.in + (a - s0) / this.SR, (m.first || 0) + mu.out + 0.25, this.SR) : new Silence();
        this.music.set(mu.id, rd);
      }
      const [x, y] = await rd.read(b - a);
      if (b === s1) { await rd.dispose?.(); this.music.set(mu.id, new Silence()); }
      const fade = Math.round(1.5 * this.SR);
      for (let j = 0; j < b - a; j++) {
        const rel = a + j - s0;
        let g = mu.vol ?? 1;
        if (mu.fadeIn && rel < fade) g *= rel / fade;
        if (mu.fadeOut && len - rel < fade) g *= (len - rel) / fade;
        L[a - this.pos + j] += x[j] * g; R[a - this.pos + j] += y[j] * g;
      }
    }
    for (let j = 0; j < n; j++) {
      L[j] = L[j] > 1 ? 1 : L[j] < -1 ? -1 : L[j];
      R[j] = R[j] > 1 ? 1 : R[j] < -1 ? -1 : R[j];
    }
    if (this.pos + n >= this.total) await this.cur?.dispose?.();
    const out = new Float32Array(2 * n); out.set(L); out.set(R, n);
    const ts = this.pos / this.SR;
    this.pos += n;
    return new AudioSample({ data: out, format: 'f32-planar', numberOfChannels: 2, sampleRate: this.SR, timestamp: ts });
  }
}

function audioOverlays(p) {
  return p.layers.filter(l => l.kind === 'video' && p.media[l.media]?.hasAudio && (l.vol ?? 1) > 0)
    .map(l => ({ id: l.id, media: l.media, start: l.start, in: l.in || 0, out: (l.in || 0) + (l.end - l.start), vol: l.vol ?? 1, fadeIn: false, fadeOut: false }));
}
function audioPlan(p) {
  const anyClipAudio = p.clips.some(c => { const m = p.media[c.media]; return m?.type === 'video' && m.hasAudio && (c.vol ?? 1) > 0; });
  const ovA = audioOverlays(p).length;
  if (!anyClipAudio && !p.music.length && !ovA) return { kind: 'none' };
  if (p.clips.length === 1 && !p.music.length && !ovA) {
    const c = p.clips[0], m = p.media[c.media];
    if (m.hasAudio && !c.fadeIn && !c.fadeOut && Math.abs((c.speed || 1) - 1) < 1e-3 && Math.abs((c.vol ?? 1) - 1) < 1e-3 && ['aac', 'opus', 'mp3'].includes(m.acodec))
      return { kind: 'copy', clip: c, media: m };
  }
  let SR = 48000;
  for (const c of p.clips) { const m = p.media[c.media]; if (m?.hasAudio && m.sampleRate) { SR = m.sampleRate; break; } }
  if (![44100, 48000].includes(SR)) SR = 48000;
  return { kind: 'mix', SR };
}

// ---------------- utama ----------------
export async function exportVideo(p, opts, onProgress, signal) {
  const { W, H, fps, bitrate } = opts;
  const total = totalDur(p);
  const N = Math.max(1, Math.round(total * fps));
  const inputs = new Map();
  const getInput = id => { if (!inputs.has(id)) inputs.set(id, new Input({ source: new BlobSource(files.get(id)), formats: ALL_FORMATS })); return inputs.get(id); };
  const plan = audioPlan(p);
  let acodec = null;
  if (plan.kind === 'mix') { acodec = await prepareAac(); if (!acodec) plan.kind = 'none'; }

  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { alpha: false });
  const { target, fh, kind } = await openTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'reserve' }), target });
  const vsrc = new CanvasSource(canvas, { codec: 'avc', bitrate, keyFrameInterval: 2, latencyMode: 'quality' });
  output.addVideoTrack(vsrc, { frameRate: fps, maximumPacketCount: Math.ceil(N * 1.02) + 60 });
  let asrc = null, mixer = null, copy = null;
  if (plan.kind === 'mix') {
    asrc = new AudioSampleSource({ codec: acodec, bitrate: 160000 });
    output.addAudioTrack(asrc, { maximumPacketCount: Math.ceil(total * plan.SR / 900) + 200 });
    mixer = new Mixer(p, plan.SR, inputs);
  } else if (plan.kind === 'copy') {
    asrc = new EncodedAudioPacketSource(plan.media.acodec);
    const tr = await getInput(plan.media.id).getPrimaryAudioTrack();
    const rate = (await tr.getSampleRate()) || 48000;
    output.addAudioTrack(asrc, { maximumPacketCount: Math.ceil(total * rate / 900) + 200 });
    const sink = new EncodedPacketSink(tr);
    const a = plan.media.first + plan.clip.in, b = plan.media.first + plan.clip.out;
    const firstPkt = (await sink.getPacket(a)) || (await sink.getFirstPacket());
    copy = { sink, it: sink.packets(firstPkt), a, b, base: firstPkt ? firstPkt.timestamp : a, cfg: await tr.getDecoderConfig(), first: true, end: false, t: 0 };
  }
  await output.start();

  const block = plan.kind === 'mix' ? Math.round(plan.SR / 2) : 0;
  async function pumpAudio(until) {
    if (plan.kind === 'mix') {
      const lim = Math.min(mixer.total, Math.round(until * plan.SR));
      while (mixer.pos < lim) { const s = await mixer.block(Math.min(block, lim - mixer.pos)); await asrc.add(s); s.close(); }
    } else if (copy) {
      while (!copy.end && copy.t < until) {
        const r = await copy.it.next();
        if (r.done || r.value.timestamp >= copy.b) { copy.end = true; break; }
        const pk = r.value;
        const ts = pk.timestamp - copy.base;
        if (ts >= total) { copy.end = true; break; }
        const np = new EncodedPacket(pk.data, pk.type, ts, pk.duration);
        await asrc.add(np, copy.first ? { decoderConfig: copy.cfg } : undefined);
        copy.first = false; copy.t = ts;
      }
    }
  }

  // video
  const sinks = new Map();
  let ci = -1, it = null, cur = null, next = null, cStart = 0, cEnd = 0, clip = null, media = null;
  const starts = []; { let t = 0; for (const c of p.clips) { starts.push(t); t += clipDur(c); } }
  // video atas video
  const ov = new Map();
  const vlayers = p.layers.filter(l => l.kind === 'video');
  async function advanceOverlays(t) {
    for (const L of vlayers) {
      const m = p.media[L.media];
      let st = ov.get(L.id);
      const on = t >= L.start && t < L.end;
      if (!on) { if (st && t >= L.end) { st.cur?.close(); st.next?.close(); await st.it.return?.(); ov.delete(L.id); } continue; }
      const src = m.first + (L.in || 0) + (t - L.start);
      if (!st) {
        if (!sinks.has(m.id)) sinks.set(m.id, new VideoSampleSink(await getInput(m.id).getPrimaryVideoTrack()));
        const it = sinks.get(m.id).samples(src, m.first + (L.in || 0) + (L.end - L.start) + 1);
        const cur = (await it.next()).value || null; const next = cur ? ((await it.next()).value || null) : null;
        st = { it, cur, next }; ov.set(L.id, st);
      }
      while (st.next && st.next.timestamp <= src + 1e-4) { st.cur.close(); st.cur = st.next; st.next = (await st.it.next()).value || null; }
    }
  }
  const provider = L => {
    if (L.kind === 'image') { const b = bitmaps.get(L.media); return b ? { src: b, w: b.width, h: b.height, rot: 0 } : null; }
    if (L.kind === 'video') { const st = ov.get(L.id); if (!st?.cur) return null; const f = st.cur.toCanvasImageSource(); return { src: f, w: f.displayWidth ?? f.width, h: f.displayHeight ?? f.height, rot: st.cur.rotation }; }
    return null;
  };
  const closeIt = async () => { cur?.close(); next?.close(); cur = next = null; if (it) await it.return?.(); it = null; };
  const t0 = performance.now();
  try {
    for (let i = 0; i < N; i++) {
      if (signal?.aborted) throw new DOMException('Dibatalkan', 'AbortError');
      const t = i / fps;
      // tukar klip bila perlu
      while (ci < p.clips.length - 1 && (ci < 0 || t >= cEnd - 1e-9)) {
        ci++; await closeIt();
        clip = p.clips[ci]; media = p.media[clip.media]; cStart = starts[ci]; cEnd = cStart + clipDur(clip);
        if (media.type === 'video') {
          if (!sinks.has(media.id)) sinks.set(media.id, new VideoSampleSink(await getInput(media.id).getPrimaryVideoTrack()));
          it = sinks.get(media.id).samples(media.first + clip.in, media.first + clip.out + 1);
          cur = (await it.next()).value || null; next = cur ? ((await it.next()).value || null) : null;
        }
      }
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      if (media.type === 'video') {
        const src = media.first + clip.in + (t - cStart) * (clip.speed || 1);
        while (next && next.timestamp <= src + 1e-4) {
          cur.close(); cur = next; next = (await it.next()).value || null;
        }
        if (cur) { const f = cur.toCanvasImageSource(); drawClip(ctx, W, H, f, f.displayWidth ?? f.width, f.displayHeight ?? f.height, cur.rotation, clip.tf, (t - cStart) / Math.max(1e-6, cEnd - cStart)); }
      } else if (media.type === 'image') {
        const b = bitmaps.get(media.id); if (b) drawClip(ctx, W, H, b, b.width, b.height, 0, clip.tf, (t - cStart) / Math.max(1e-6, cEnd - cStart));
      }
      await advanceOverlays(t);
      drawLayers(ctx, W, H, p, t, provider, total);
      await vsrc.add(t, 1 / fps);
      await pumpAudio(t + 1);
      if (i % 10 === 0 || i === N - 1) {
        const el = (performance.now() - t0) / 1000, f = (i + 1) / N;
        onProgress?.({ frac: f, eta: f > 0.01 ? el / f - el : null, frame: i + 1, frames: N });
      }
    }
    await closeIt();
    for (const st of ov.values()) { st.cur?.close(); st.next?.close(); await st.it.return?.(); }
    await pumpAudio(total + 1);
    vsrc.close(); asrc?.close();
    await output.finalize();
  } catch (e) {
    await closeIt().catch(() => { });
    try { await output.cancel(); } catch { }
    for (const inp of inputs.values()) inp.dispose?.();
    await clearOutput();
    throw e;
  }
  for (const inp of inputs.values()) inp.dispose?.();
  let file;
  if (kind === 'opfs') file = await fh.getFile();
  else file = new File([target.buffer], OUT_NAME, { type: 'video/mp4' });
  return { file, seconds: (performance.now() - t0) / 1000, audio: plan.kind };
}
