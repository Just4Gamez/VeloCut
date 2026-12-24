// VeloCut: model projek dan fungsi bantu masa.
import { SUB_DEFAULT } from './render.js';

export const uid = () => Math.random().toString(36).slice(2, 10);

export function newProject(name) {
  return {
    v: 1, id: uid(), name: name || 'Projek baru', created: Date.now(), updated: Date.now(),
    w: 1080, h: 1920,
    media: {},   // id -> {id,name,size,lastModified,type,duration,w,h,hasAudio,fps}
    clips: [],   // trek utama: {id, media, in, out, speed, vol}
    layers: [],  // {id, kind:'text'|'image', start, end, full, ...}
    subs: { on: true, cues: [], style: { ...SUB_DEFAULT }, name: '' },
    music: [],   // {id, media, start, in, out, vol, fadeIn, fadeOut}
  };
}

export const clipDur = c => (c.out - c.in) / (c.speed || 1);

export function clipStarts(p) {
  const s = []; let t = 0;
  for (const c of p.clips) { s.push(t); t += clipDur(c); }
  return s;
}
export function totalDur(p) {
  let t = 0; for (const c of p.clips) t += clipDur(c);
  return t;
}
// cari klip pada masa t -> {i, clip, start, src}
export function clipAt(p, t) {
  let s = 0;
  for (let i = 0; i < p.clips.length; i++) {
    const c = p.clips[i], d = clipDur(c);
    if (t < s + d || i === p.clips.length - 1) {
      const local = Math.max(0, Math.min(d, t - s));
      return { i, clip: c, start: s, end: s + d, src: c.in + local * (c.speed || 1) };
    }
    s += d;
  }
  return null;
}

// ---------- SRT ----------
function parseTime(s) {
  const m = s.trim().match(/(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/);
  if (!m) return NaN;
  return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4].padEnd(3, '0')) / 1000;
}
export function parseSrt(text) {
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const cues = [];
  const blocks = text.split(/\n\s*\n/);
  for (const b of blocks) {
    const lines = b.split('\n').filter(l => l.trim() !== '' || false);
    const ti = lines.findIndex(l => l.includes('-->'));
    if (ti < 0) continue;
    const [a, z] = lines[ti].split('-->');
    const start = parseTime(a), end = parseTime(z);
    if (!isFinite(start) || !isFinite(end)) continue;
    const body = lines.slice(ti + 1)
      .map(l => l.replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '').trim())
      .filter(Boolean).join('\n');
    if (!body) continue;
    cues.push({ id: uid(), start, end: Math.max(end, start + 0.05), text: body });
  }
  cues.sort((x, y) => x.start - y.start);
  return cues;
}
function fmt(t) {
  const ms = Math.max(0, Math.round(t * 1000));
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
}
export function toSrt(cues) {
  return cues.map((c, i) => `${i + 1}\n${fmt(c.start)} --> ${fmt(c.end)}\n${c.text}\n`).join('\n');
}

export function fmtTime(t, frac = true) {
  if (!isFinite(t)) t = 0;
  t = Math.max(0, t);
  const m = Math.floor(t / 60), s = Math.floor(t % 60), d = Math.floor((t % 1) * 10);
  const h = Math.floor(m / 60);
  const mm = h ? `${h}:${String(m % 60).padStart(2, '0')}` : `${m}`;
  return `${mm}:${String(s).padStart(2, '0')}${frac ? '.' + d : ''}`;
}

// Susun lapisan dalam lorong supaya tidak bertindih di garis masa.
export function lanes(items, startOf, endOf) {
  const ends = []; const out = new Map();
  const sorted = [...items].sort((a, b) => startOf(a) - startOf(b));
  for (const it of sorted) {
    let lane = ends.findIndex(e => e <= startOf(it) + 1e-6);
    if (lane < 0) { lane = ends.length; ends.push(0); }
    ends[lane] = endOf(it);
    out.set(it.id, lane);
  }
  return { map: out, count: Math.max(1, ends.length) };
}
