// VeloCut: aplikasi utama.
import { newProject, uid, clipDur, clipStarts, totalDur, clipAt, parseSrt, toSrt, fmtTime } from './model.js';
import { loadFonts, FONTS, SUB_DEFAULT, cueAt, TEXT_DEFAULT, applyPreset, normText, rgba } from './render.js';
import { files, bitmaps, thumbs, probe, makeThumbs, matchFile, loadBitmap, detectBox } from './media.js';
import { Player, forgetUrl } from './player.js';
import { Timeline } from './timeline.js';
import { exportVideo, checkSupport, storageInfo, clearOutput } from './export.js';
import { storeOk, saveMedia, loadMedia, storedIds, dropMedia, storedBytes, askPersist } from './store.js';

const $ = s => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k instanceof Node ? k : document.createTextNode(k));
  return e;
};

export const APP_VERSION = '1.8.1';
// ---------------- tetapan (disimpan dalam telefon) ----------------
const KEY_SET = 'vc.settings';
const SET_DEFAULT = { size: 'auto', autoFill: true, exRes: 'auto', exQ: 'auto', exFps: 'auto', wmText: 'ATINY SARANGHAE', font: 'Poppins' };
function loadSet() { try { return Object.assign({}, SET_DEFAULT, JSON.parse(localStorage.getItem(KEY_SET)) || {}); } catch { return { ...SET_DEFAULT }; } }
let S0 = loadSet();
function saveSet() { try { localStorage.setItem(KEY_SET, JSON.stringify(S0)); } catch { } }

let P = null;              // projek semasa
let sel = null;            // {kind:'clip'|'layer'|'cue'|'music', id}
let hist = [], histI = -1;
let player, tl;
const KEY_INDEX = 'vc.projects', KEY_P = id => 'vc.p.' + id;

// ---------------- simpan projek (localStorage) ----------------
function loadIndex() { try { return JSON.parse(localStorage.getItem(KEY_INDEX)) || []; } catch { return []; } }
function saveIndex(l) { try { localStorage.setItem(KEY_INDEX, JSON.stringify(l)); } catch { } }
function persist() {
  if (!P) return;
  P.updated = Date.now();
  try {
    localStorage.setItem(KEY_P(P.id), JSON.stringify(P));
    const idx = loadIndex().filter(x => x.id !== P.id);
    const c0 = P.clips[0];
    const thumb = c0 ? (thumbs.get(c0.media)?.[0]?.url || null) : null;
    idx.unshift({ id: P.id, name: P.name, updated: P.updated, dur: totalDur(P), thumb });
    saveIndex(idx);
  } catch (e) { console.warn('simpan projek', e); toast('Ruang simpanan pelayar penuh. Projek mungkin tidak disimpan.'); }
}

// ---------------- sejarah (buat asal) ----------------
function usedMedia(p) {
  const u = new Set();
  for (const c of p.clips) u.add(c.media);
  for (const c of p.music) u.add(c.media);
  for (const l of p.layers) if (l.media) u.add(l.media);
  return u;
}
function commit() {
  const used = usedMedia(P);
  for (const id of Object.keys(P.media)) if (!used.has(id)) delete P.media[id];
  const s = JSON.stringify(P);
  if (hist[histI] === s) { refresh(); return; }
  hist = hist.slice(0, histI + 1); hist.push(s);
  if (hist.length > 60) hist.shift();
  histI = hist.length - 1;
  persist(); refresh();
}
function undo() { if (histI > 0) { histI--; P = JSON.parse(hist[histI]); fixSel(); persist(); refresh(); } }
function redo() { if (histI < hist.length - 1) { histI++; P = JSON.parse(hist[histI]); fixSel(); persist(); refresh(); } }
function fixSel() {
  if (!sel) return;
  const ok = sel.kind === 'clip' ? P.clips.some(c => c.id === sel.id)
    : sel.kind === 'layer' ? P.layers.some(c => c.id === sel.id)
      : sel.kind === 'cue' ? P.subs.cues.some(c => c.id === sel.id)
        : P.music.some(c => c.id === sel.id);
  if (!ok) sel = null;
}

function refresh(redrawOnly = false) {
  if (!P) return;
  player.selected = sel?.kind === 'layer' ? sel.id : sel?.kind === 'cue' ? 'subs' : null;
  if (!redrawOnly) { player.setProject(P); tl.p = P; tl.sel = sel; tl.render(); tl.setTime(player.T); renderToolbar(); }
  else player.draw();
  $('#tTotal').textContent = fmtTime(totalDur(P));
  $('#btnUndo').disabled = histI <= 0; $('#btnRedo').disabled = histI >= hist.length - 1;
  $('#emptyHint').classList.toggle('hidden', P.clips.length > 0);
  $('#edName').textContent = P.name;
}

// ---------------- sejarah pelayar (butang kembali Android) ----------------
let hasH = false;
function pushH() { try { history.pushState({ ed: 1 }, ''); hasH = true; } catch { hasH = false; } }

// ---------------- kotak soalan ----------------
function askConfirm(title, msg, okLabel = 'Ya', only = false) {
  return new Promise(res => {
    const back = el('div', { class: 'dlg-back' });
    const done = v => { back.remove(); res(v); };
    back.append(el('div', { class: 'dlg' }, el('h3', {}, title), msg ? el('p', {}, msg) : null,
      el('div', { class: 'btn-row' }, only ? null : el('button', { class: 'chip', onclick: () => done(false) }, 'Batal'), el('button', { class: 'chip on', onclick: () => done(true) }, okLabel))));
    document.body.append(back);
  });
}

// ---------------- mesej ----------------
let toastT;
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), ms);
}
function pick(id) {
  return new Promise(res => {
    const inp = $(id); inp.value = '';
    inp.onchange = () => res(Array.from(inp.files || []));
    inp.click();
  });
}

// ---------------- laman utama ----------------
function showHome() {
  if (player) player.pause();
  P = null; sel = null;
  $('#editor').classList.add('hidden'); $('#home').classList.remove('hidden');
  closeSheet(true);
  const list = $('#projList'); list.innerHTML = '';
  const idx = loadIndex();
  $('#projTitle').classList.toggle('hidden', !idx.length);
  if (!idx.length) list.append(el('div', { class: 'empty' }, 'Belum ada projek. Tekan "Projek baru" dan pilih video dari telefon.'));
  for (const it of idx) {
    const d = new Date(it.updated);
    list.append(el('div', { class: 'proj', onclick: () => openProject(it.id) },
      it.thumb ? el('img', { src: it.thumb, alt: '' }) : el('div', { class: 'ph' }),
      el('div', { class: 'meta' }, el('div', { class: 'nm' }, it.name), el('div', { class: 'sub' }, `${fmtTime(it.dur, false)} · ${d.toLocaleDateString('ms-MY')} ${d.toLocaleTimeString('ms-MY', { hour: '2-digit', minute: '2-digit' })}`)),
      el('button', { class: 'dup', onclick: e => { e.stopPropagation(); duplicateProject(it); } }, 'Salin'),
      el('button', {
        class: 'del', onclick: e => {
          e.stopPropagation();
          askConfirm(`Padam projek "${it.name}"?`, 'Video asal dalam telefon tidak terjejas.', 'Padam').then(ok => {
            if (!ok) return;
            try { localStorage.removeItem(KEY_P(it.id)); } catch { }
            saveIndex(loadIndex().filter(x => x.id !== it.id)); showHome();
            saveQ = saveQ.then(cleanStored);
          });
        }
      }, 'Padam')));
  }
}

// Salin projek: semua klip, potongan, teks, sari kata dan tetapan. Video asal dalam telefon
// tidak disalin (kedua-dua projek guna fail yang sama), jadi padam satu tidak menjejaskan yang lain.
function duplicateProject(it) {
  let p;
  try { p = JSON.parse(localStorage.getItem(KEY_P(it.id))); } catch { }
  if (!p) { toast('Projek tidak dapat disalin.'); return; }
  const names = new Set(loadIndex().map(x => x.name));
  let name = `${p.name} (salinan)`, n = 2;
  while (names.has(name)) name = `${p.name} (salinan ${n++})`;
  p.id = uid(); p.name = name; p.created = p.updated = Date.now();
  try {
    localStorage.setItem(KEY_P(p.id), JSON.stringify(p));
    const idx = loadIndex();
    const at = Math.max(0, idx.findIndex(x => x.id === it.id));
    idx.splice(at, 0, { id: p.id, name: p.name, updated: p.updated, dur: totalDur(p), thumb: it.thumb || null });
    saveIndex(idx);
  } catch (e) {
    try { localStorage.removeItem(KEY_P(p.id)); } catch { }
    toast('Ruang simpanan pelayar penuh. Projek tidak dapat disalin.'); return;
  }
  showHome();
  toast(`"${name}" dibuat`);
}

async function newProjectFlow() {
  const fl = await pick('#pickClips');
  if (!fl.length) return;
  const d = new Date();
  P = newProject(`Projek ${d.getDate()}.${d.getMonth() + 1} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
  hist = []; histI = -1; sel = null;
  enterEditor();
  await addClipFiles(fl);
}

async function openProject(id) {
  let p;
  try { p = JSON.parse(localStorage.getItem(KEY_P(id))); } catch { }
  if (!p) { toast('Projek tidak dapat dibuka.'); return; }
  P = p; hist = []; histI = -1; sel = null;
  // potong teks/gambar yang terlebih dari hujung video (projek lama)
  { const tot = totalDur(P); if (tot > 0) for (const L of P.layers) if (!L.full && L.end > tot + 0.01 && L.start < tot) L.end = tot; }
  enterEditor();
  const used = usedMedia(P);
  let missing = Object.values(P.media).filter(m => used.has(m.id) && !files.has(m.id));
  if (missing.length && storeOk) {
    // ambil fail yang disimpan dalam app
    toast('Membuka fail projek…', 30000);
    let got = 0;
    for (const m of missing) {
      const f = await loadMedia(m.id);
      if (!P || P.id !== id) return;
      if (!f) continue;
      files.set(m.id, f); forgetUrl(m.id); got++;
      if (m.type === 'image') { try { bitmaps.set(m.id, await loadBitmap(f)); } catch { } }
      makeThumbs(m, throttle(() => tl.render(), 400)).then(() => { tl.render(); if (P && P.id === id) persist(); });
    }
    $('#toast').classList.add('hidden');
    missing = missing.filter(m => !files.has(m.id));
    if (got) { refresh(); player.seek(player.T, true); }
  }
  if (missing.length) setTimeout(() => relinkSheet(missing), 300);
}

function enterEditor() {
  $('#home').classList.add('hidden'); $('#editor').classList.remove('hidden');
  pushH();
  player.T = 0;
  requestAnimationFrame(() => { tl.p = P; tl.fitZoom(); commit(); player.resize(); });
}

// ---------------- tambah media ----------------
// Saiz projek ikut bentuk standard yang paling hampir (9:16, 16:9, 1:1, 4:5), supaya rakaman
// skrin telefon (9:20 dan lain-lain) tidak jadi terlalu tinggi dan sempit.
function setSizeFrom(m) {
  const fixed = { '9:16': [1080, 1920], '16:9': [1920, 1080], '1:1': [1080, 1080], '4:5': [1080, 1350] }[S0.size];
  if (fixed) { P.w = fixed[0]; P.h = fixed[1]; return; }
  const ar = (m.w || 9) / (m.h || 16);
  const opts = [[9 / 16, 1080, 1920], [16 / 9, 1920, 1080], [1, 1080, 1080], [4 / 5, 1080, 1350]];
  let best = opts[0];
  for (const o of opts) if (Math.abs(Math.log(ar / o[0])) < Math.abs(Math.log(ar / best[0]))) best = o;
  P.w = best[1]; P.h = best[2];
}
// Isi skrin pintar: buang jalur hitam dalam video dahulu, kemudian penuhkan skrin.
async function smartFill(c, quiet) {
  const m = P.media[c.media]; const tf = tfOf(c);
  tf.fit = 'fill'; tf.zoom = 1; tf.px = tf.py = 0;
  if (m?.type === 'video') {
    if (!('box' in m) && !quiet) toast('Mencari tepi hitam…', 8000);
    const box = await detectBox(m);
    if (box) tf.box = box; else delete tf.box;
    if (!quiet) $('#toast').classList.add('hidden');
  }
}
// Simpan salinan fail dalam app (satu demi satu, di belakang) supaya projek dibuka semula tanpa pilih fail
let saveQ = Promise.resolve(), askedPersist = false;
function keepFile(m, file) {
  if (!storeOk || !file) return;
  saveQ = saveQ.then(async () => {
    if (!askedPersist) { askedPersist = true; await askPersist(); }
    const big = file.size > 40e6;
    if (big) toast('Menyimpan video dalam app, supaya tak perlu pilih semula nanti…', 120000);
    const r = await saveMedia(m.id, file);
    if (r === true) { if (big) toast('Video disimpan dalam app'); }
    else if (r === 'space') toast('Ruang telefon tidak cukup untuk simpan fail ini dalam app. Bila buka projek semula, pilih fail sekali lagi.', 7000);
    else toast('Fail tidak dapat disimpan dalam app. Bila buka projek semula, pilih fail sekali lagi.', 7000);
  }).catch(e => console.warn(e));
}
// Buang fail tersimpan yang tiada projek guna lagi
async function cleanStored() {
  if (!storeOk) return;
  const keep = new Set(P ? Object.keys(P.media) : []);
  for (const it of loadIndex()) {
    try { const p = JSON.parse(localStorage.getItem(KEY_P(it.id))); for (const id of Object.keys(p?.media || {})) keep.add(id); } catch { }
  }
  const ids = await storedIds();
  await dropMedia(ids.filter(id => !keep.has(id)));
}
async function probeMany(fl) {
  const out = [];
  for (let i = 0; i < fl.length; i++) {
    toast(`Membaca fail ${i + 1}/${fl.length}…`, 60000);
    try { const m = await probe(fl[i]); out.push(m); keepFile(m, fl[i]); }
    catch (e) { console.error(e); toast(`${fl[i].name}: ${e.message || 'tidak dapat dibaca'}`, 5000); await sleep(2500); }
  }
  $('#toast').classList.add('hidden');
  return out;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function addClipFiles(fl) {
  const ms = await probeMany(fl);
  const vis = ms.filter(m => m.type === 'video' || m.type === 'image');
  if (!vis.length) { if (ms.length) toast('Pilih fail video atau gambar.'); commit(); return; }
  if (!P.clips.length) setSizeFrom(vis[0]);
  // masuk selepas klip di kepala main
  let at = P.clips.length;
  if (P.clips.length) { const c = clipAt(P, player.T); if (c) at = c.i + 1; }
  const newClips = vis.map(m => {
    P.media[m.id] = m;
    return { id: uid(), media: m.id, in: 0, out: m.type === 'image' ? 3 : m.duration, speed: 1, vol: 1 };
  });
  P.clips.splice(at, 0, ...newClips);
  // video yang bentuknya hampir sama dengan projek (atau ada jalur hitam) terus penuhkan skrin
  for (const c of newClips) {
    const m = P.media[c.media]; if (m.type !== 'video') continue;
    if (!('box' in m)) toast('Menyemak bentuk video…', 15000);
    const r = (m.w / m.h) / (P.w / P.h);
    const box = await detectBox(m);
    if (S0.autoFill && (box || (r > 0.75 && r < 1.34 && Math.abs(r - 1) > 0.01))) await smartFill(c, true);
  }
  if (tl.pps * totalDur(P) < 200 || at === 0) tl.fitZoom();
  commit();
  for (const m of vis) makeThumbs(m, throttle(() => tl.render(), 400)).then(() => persist());
  toast(`${vis.length} klip ditambah`);
}
function throttle(fn, ms) { let t = 0, tm; return () => { const n = Date.now(); clearTimeout(tm); if (n - t > ms) { t = n; fn(); } else tm = setTimeout(() => { t = Date.now(); fn(); }, ms); }; }

function needClips() { if (!P.clips.length) { toast('Tambah klip video dulu.'); return true; } return false; }

function addText(preset) {
  if (needClips()) return;
  const T = player.T, tot = totalDur(P);
  const L = normText(Object.assign({ id: uid(), kind: 'text', start: Math.min(T, Math.max(0, tot - 1)), end: Math.min(tot, T + 3), full: false, text: 'Teks anda', x: 0.5, y: 0.42 }, JSON.parse(JSON.stringify(TEXT_DEFAULT)), FONTS.some(f => f[0] === S0.font) ? { font: S0.font } : {}, preset || {}));
  if (preset?.preset) { applyPreset(L, preset.preset); delete L.preset; }
  if (L.end - L.start < 0.5) L.end = Math.min(tot, L.start + 3);
  P.layers.push(L); sel = { kind: 'layer', id: L.id }; commit();
  textSheet(L, !preset);
}
function addWatermark() {
  if (needClips()) return;
  const ex = P.layers.find(l => l.wm);
  if (ex) { sel = { kind: 'layer', id: ex.id }; refresh(); (ex.kind === 'text' ? textSheet(ex) : imageSheet(ex)); return; }
  addText({ wm: true, full: true, text: S0.wmText || 'ATINY SARANGHAE', size: 36, x: 0.79, y: 0.14, preset: 'wm' });
}
async function addImageLayer(asWm) {
  if (needClips()) return;
  const fl = await pick('#pickImage'); if (!fl.length) return;
  const [m] = await probeMany(fl); if (!m) return;
  if (m.type !== 'image') { toast('Pilih fail gambar.'); return; }
  P.media[m.id] = m;
  const T = player.T, tot = totalDur(P);
  const L = { id: uid(), kind: 'image', media: m.id, start: Math.min(T, tot - 0.5), end: Math.min(tot, T + 3), full: !!asWm, wm: !!asWm, x: asWm ? 0.79 : 0.5, y: asWm ? 0.135 : 0.5, w: asWm ? 0.32 : 0.5, opacity: asWm ? 0.9 : 1 };
  if (asWm) for (const l of P.layers) l.wm = false;
  P.layers.push(L); sel = { kind: 'layer', id: L.id }; commit(); imageSheet(L);
}
async function addMusic() {
  if (needClips()) return;
  const fl = await pick('#pickAudio'); if (!fl.length) return;
  const [m] = await probeMany(fl); if (!m) return;
  if (!m.hasAudio) { toast('Fail ini tiada bunyi yang boleh dibaca.'); return; }
  P.media[m.id] = m;
  const T = Math.min(player.T, totalDur(P) - 0.5), tot = totalDur(P);
  const mu = { id: uid(), media: m.id, start: Math.max(0, T), in: 0, out: Math.min(m.duration, Math.max(0.5, tot - Math.max(0, T))), vol: 1, fadeIn: false, fadeOut: true };
  P.music.push(mu); sel = { kind: 'music', id: mu.id }; commit(); musicSheet(mu);
}
async function importSrt(replace = true) {
  const fl = await pick('#pickSrt'); if (!fl.length) return;
  const txt = await fl[0].text();
  const cues = parseSrt(txt);
  if (!cues.length) { toast('Tiada sari kata dijumpai dalam fail ini. Pastikan ia fail .srt.', 4000); return; }
  P.subs.cues = replace ? cues : [...P.subs.cues, ...cues].sort((a, b) => a.start - b.start);
  P.subs.on = true; P.subs.name = fl[0].name;
  commit();
  const tot = totalDur(P);
  const late = cues.filter(c => c.start >= tot).length;
  toast(`${cues.length} baris sari kata dimasukkan` + (late ? ` (${late} selepas hujung video)` : ''), 3500);
}

// ---------------- operasi item ----------------
const findSel = () => {
  if (!sel) return null;
  if (sel.kind === 'clip') return P.clips.find(c => c.id === sel.id);
  if (sel.kind === 'layer') return P.layers.find(c => c.id === sel.id);
  if (sel.kind === 'cue') return P.subs.cues.find(c => c.id === sel.id);
  if (sel.kind === 'music') return P.music.find(c => c.id === sel.id);
};
function clipInfo(id) { const i = P.clips.findIndex(c => c.id === id); const st = clipStarts(P); return { i, c: P.clips[i], start: st[i], end: st[i] + clipDur(P.clips[i]) }; }

function splitAt() {
  const T = player.T;
  const it = findSel();
  if (sel.kind === 'clip') {
    const { c, start, end, i } = clipInfo(it.id);
    if (T <= start + 0.1 || T >= end - 0.1) { toast('Letak garis merah di tengah klip untuk belah.'); return; }
    const src = c.in + (T - start) * (c.speed || 1);
    const b = { ...JSON.parse(JSON.stringify(c)), id: uid(), in: src, fadeIn: false }; c.fadeOut = false;
    c.out = src; P.clips.splice(i + 1, 0, b);
    sel = { kind: 'clip', id: b.id };
  } else if (sel.kind === 'music') {
    const len = it.out - it.in, rel = T - it.start;
    if (rel <= 0.1 || rel >= len - 0.1) { toast('Letak garis merah di tengah muzik untuk belah.'); return; }
    const b = { ...it, id: uid(), start: T, in: it.in + rel, fadeIn: false };
    it.out = it.in + rel; it.fadeOut = false; P.music.push(b); sel = { kind: 'music', id: b.id };
  } else if (sel.kind === 'layer' && !it.full) {
    if (T <= it.start + 0.1 || T >= it.end - 0.1) { toast('Letak garis merah di tengah item untuk belah.'); return; }
    const b = JSON.parse(JSON.stringify(it)); b.id = uid(); b.start = T; if (it.kind === 'video') b.in = (it.in || 0) + (T - it.start); it.end = T; P.layers.push(b); sel = { kind: 'layer', id: b.id };
  }
  commit(); toast('Dibelah');
}
function trimTo(side) {
  const T = player.T, it = findSel();
  if (sel.kind === 'clip') {
    const { c, start, end } = clipInfo(it.id);
    if (T <= start + 0.05 || T >= end - 0.05) { toast('Letak garis merah di dalam klip ini dulu.'); return; }
    const src = c.in + (T - start) * (c.speed || 1);
    if (side === 'l') c.in = src; else c.out = src;
    if (side === 'l') player.T = start;
  } else if (sel.kind === 'music') {
    const rel = T - it.start, len = it.out - it.in;
    if (rel <= 0.05 || rel >= len - 0.05) { toast('Letak garis merah di dalam muzik ini dulu.'); return; }
    if (side === 'l') { it.in += rel; it.start = T; } else it.out = it.in + rel;
  } else {
    if (side === 'l' && it.kind === 'video') { const nt = Math.min(T, it.end - 0.1); it.in = Math.max(0, (it.in || 0) + (nt - it.start)); it.start = nt; }
    else if (side === 'l') { it.start = Math.min(T, it.end - 0.1); if (it.full) it.full = false; }
    else { it.end = Math.max(T, it.start + 0.1); if (it.full) it.full = false; }
    if (it.start >= it.end) it.end = it.start + 0.5;
  }
  if (sel.kind === 'cue') P.subs.cues.sort((a, b) => a.start - b.start);
  commit();
}
function moveHere() {
  const it = findSel(), T = player.T;
  if (sel.kind === 'music') it.start = T;
  else { const d = it.end - it.start; it.start = T; it.end = T + d; it.full = false; }
  if (sel.kind === 'cue') P.subs.cues.sort((a, b) => a.start - b.start);
  commit();
}
function moveClip(dir) {
  const { i } = clipInfo(sel.id), j = i + dir;
  if (j < 0 || j >= P.clips.length) return;
  [P.clips[i], P.clips[j]] = [P.clips[j], P.clips[i]];
  player.T = clipStarts(P)[j]; commit();
}
function duplicate() {
  const it = findSel(); const b = JSON.parse(JSON.stringify(it)); b.id = uid();
  if (sel.kind === 'clip') { const { i } = clipInfo(it.id); P.clips.splice(i + 1, 0, b); }
  else if (sel.kind === 'layer') { if (!b.full) { const d = b.end - b.start; b.start = b.end; b.end = b.start + d; } else { b.x = Math.min(0.9, b.x + 0.05); b.y = Math.min(0.9, b.y + 0.05); b.wm = false; } P.layers.push(b); }
  else if (sel.kind === 'music') { b.start = it.start + (it.out - it.in); P.music.push(b); }
  sel = { kind: sel.kind, id: b.id }; commit(); toast('Disalin');
}
function removeSel() {
  if (sel.kind === 'clip') P.clips = P.clips.filter(c => c.id !== sel.id);
  else if (sel.kind === 'layer') P.layers = P.layers.filter(c => c.id !== sel.id);
  else if (sel.kind === 'cue') P.subs.cues = P.subs.cues.filter(c => c.id !== sel.id);
  else if (sel.kind === 'music') P.music = P.music.filter(c => c.id !== sel.id);
  sel = null; commit(); toast('Dipadam');
}

// seret di garis masa
let dragOrig = null;
function onTlEdit(kind, id, side, dt) {
  const it = kind === 'clip' ? P.clips.find(c => c.id === id) : kind === 'layer' ? P.layers.find(c => c.id === id) : kind === 'cue' ? P.subs.cues.find(c => c.id === id) : P.music.find(c => c.id === id);
  if (!it) return;
  if (!dragOrig) { dragOrig = { ...it }; snapPts = snapPoints(kind, id); lastSnap = null; }
  const o = dragOrig;
  if (kind === 'clip') {
    const m = P.media[it.media], sp = it.speed || 1;
    if (m.type === 'image') { it.out = Math.max(0.3, o.out + (side === 'r' ? dt : -dt)); }
    else if (side === 'l') it.in = Math.max(0, Math.min(o.out - 0.2, o.in + dt * sp));
    else if (side === 'r') it.out = Math.min(m.duration, Math.max(o.in + 0.2, o.out + dt * sp));
  } else if (kind === 'music') {
    const m = P.media[it.media], len = o.out - o.in;
    if (side === 'm') it.start = Math.max(0, snapMove(o.start + dt, len));
    else if (side === 'l') { const d = Math.max(-o.in, Math.min(len - 0.2, snapT(o.start + dt) - o.start)); it.start = Math.max(0, o.start + d); it.in = o.in + (it.start - o.start); }
    else it.out = Math.min(m.duration, Math.max(o.in + 0.2, snapT(o.start + len + dt) - o.start + o.in));
  } else if (kind === 'layer' && it.kind === 'video') {
    const m = P.media[it.media];
    if (side === 'm') { const d = o.end - o.start; it.start = Math.max(0, snapMove(o.start + dt, d)); it.end = it.start + d; }
    else if (side === 'l') { const d = Math.max(-(o.in || 0), Math.min(o.end - o.start - 0.2, snapT(o.start + dt) - o.start)); it.start = Math.max(0, o.start + d); it.in = (o.in || 0) + (it.start - o.start); }
    else it.end = Math.max(o.start + 0.2, Math.min(o.start + m.duration - (o.in || 0), totalDur(P), snapT(o.end + dt)));
  } else {
    // teks, gambar dan sari kata tidak boleh melebihi hujung video
    const tot = totalDur(P);
    if (side === 'm') { const d = Math.min(o.end - o.start, tot); it.start = Math.max(0, Math.min(tot - d, snapMove(o.start + dt, d))); it.end = it.start + d; }
    else if (side === 'l') it.start = Math.max(0, Math.min(o.end - 0.1, snapT(o.start + dt)));
    else it.end = Math.min(tot, Math.max(o.start + 0.1, snapT(o.end + dt)));
  }
  tl.snapAt = lastSnap;
  tl.render(); player.setProject(P);
}
// Lekat (snap) pada hujung video, kepala main dan tepi item lain bila hujung item ditarik dekat
let snapPts = null, lastSnap = null;
function snapPoints(kind, id) {
  const pts = [0, totalDur(P), player.T, ...clipStarts(P)];
  for (const L of P.layers) if (L.id !== id && !L.full) pts.push(L.start, L.end);
  for (const a of P.music) if (a.id !== id) pts.push(a.start, a.start + a.out - a.in);
  if (kind === 'cue') for (const c of P.subs.cues) if (c.id !== id) pts.push(c.start, c.end);
  return pts;
}
function findSnap(t) {
  const th = 14 / tl.pps; let best = t, bd = th;
  for (const s of snapPts || []) { const d = Math.abs(s - t); if (d < bd) { bd = d; best = s; } }
  return best;
}
function markSnap(at) {
  if (at != null && lastSnap !== at) { try { navigator.vibrate?.(8); } catch { } }
  lastSnap = at;
}
function snapT(t) { const b = findSnap(t); markSnap(b !== t ? b : null); return b; }
function snapMove(start, len) {
  const a = findSnap(start); if (a !== start) { markSnap(a); return a; }
  const b = findSnap(start + len); if (b !== start + len) { markSnap(b); return b - len; }
  markSnap(null); return start;
}
function onTlEditEnd(kind) { dragOrig = null; snapPts = null; lastSnap = null; tl.snapAt = null; if (kind === 'cue') P.subs.cues.sort((a, b) => a.start - b.start); commit(); }

// ---------------- bar alat ----------------
// Ikon bar bawah (garis, satu gaya). Tiada tulisan; tekan lama untuk lihat nama butang.
const ICONS = {
  addClip: '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="M16 10.5l6-3.5v10l-6-3.5"/><path d="M9 9v6M6 12h6"/>',
  text: '<path d="M5 7V4h14v3M12 4v16M8.5 20h7"/>',
  srt: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 11h12M6 15h5M13 15h5"/>',
  layer: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="M21 15l-5-5L5 21"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  watermark: '<path d="M12 2.7C8 7.6 6 11 6 14.5a6 6 0 0 0 12 0C18 11 16 7.6 12 2.7z"/>',
  mixer: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  project: '<rect x="5" y="2" width="14" height="20" rx="2.5"/><path d="M9 6H8.5V8M15 18h.5v-2"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  split: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12"/>',
  trimL: '<path d="M4 4v16M20 12H8M12 8l-4 4 4 4"/>',
  trimR: '<path d="M20 4v16M4 12h12M12 8l4 4-4 4"/>',
  volume: '<path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
  speed: '<path d="M4.6 18.5a9 9 0 1 1 14.8 0"/><path d="M12 14l4.5-5"/><circle cx="12" cy="14" r="1.6"/>',
  crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14"/>',
  moveL: '<rect x="12" y="6" width="10" height="12" rx="2"/><path d="M9 12H2M5.5 8.5L2 12l3.5 3.5"/>',
  moveR: '<rect x="2" y="6" width="10" height="12" rx="2"/><path d="M15 12h7M18.5 8.5L22 12l-3.5 3.5"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  trashAll: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-14"/><path d="M9.5 10.5l5 6M14.5 10.5l-5 6"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-14M10 11v6M14 11v6"/>',
  edit: '<path d="M16.5 3.5l4 4L8 20H4v-4L16.5 3.5z"/><path d="M13.5 6.5l4 4"/>',
  style: '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.9-.7-1.4-.7-2.3 0-1 .8-1.7 1.8-1.7H17a4 4 0 0 0 4-4C21 6.7 17 3 12 3z"/><circle cx="7.5" cy="11" r="1.2"/><circle cx="10.5" cy="7" r="1.2"/><circle cx="15" cy="7.5" r="1.2"/>',
  moveHere: '<path d="M17 4v17M13.5 3h7L17 7z"/><path d="M2 14h10M9 11l3 3-3 3"/>',
};
const svgIcon = name => '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + ICONS[name] + '</svg>';
let tipT;
function showTip(btn, label) {
  let t = $('#toolTip');
  if (!t) { t = el('div', { id: 'toolTip', class: 'tool-tip hidden' }); document.body.append(t); }
  t.textContent = label; t.classList.remove('hidden');
  const r = btn.getBoundingClientRect(), w = t.offsetWidth;
  t.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, r.left + r.width / 2 - w / 2)) + 'px';
  t.style.top = (r.top - t.offsetHeight - 8) + 'px';
  clearTimeout(tipT); tipT = setTimeout(hideTip, 1600);
}
function hideTip() { $('#toolTip')?.classList.add('hidden'); }
function tool(ic, label, fn, extra = '') {
  const b = el('button', { class: 'tool ' + extra, 'aria-label': label, title: label, html: svgIcon(ic) });
  let timer = null, long = false;
  b.addEventListener('pointerdown', () => { long = false; clearTimeout(timer); timer = setTimeout(() => { long = true; showTip(b, label); }, 450); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => clearTimeout(timer));
  b.addEventListener('contextmenu', e => e.preventDefault());
  // tekan lama hanya tunjuk nama, tidak jalankan butang
  b.addEventListener('click', e => { if (long) { long = false; return; } hideTip(); fn(e); });
  return b;
}
function renderToolbar() {
  const tb = $('#toolbar'); tb.innerHTML = '';
  const it = findSel();
  if (!it) { sel = null; }
  if (!sel) {
    tb.append(
      tool('addClip', 'Tambah klip', async () => addClipFiles(await pick('#pickClips'))),
      tool('text', 'Teks', () => addText()),
      tool('srt', 'Sari kata SRT', () => subsSheet()),
      tool('layer', 'Lapisan foto/video', () => overlaySheet()),
      tool('music', 'Muzik', () => addMusic()),
      tool('watermark', 'Watermark', () => addWatermark()),
      tool('mixer', 'Campur bunyi', () => mixerSheet()),
      tool('project', 'Saiz projek', () => projectSheet()),
    );
    return;
  }
  const close = tool('close', 'Tutup', () => { sel = null; refresh(); }, 'back');
  const names = { clip: 'Klip', layer: it.wm ? 'Watermark' : it.kind === 'image' ? 'Gambar' : it.kind === 'video' ? 'Video atas' : 'Teks', cue: 'Sari kata', music: 'Muzik' };
  tb.append(close, el('span', { class: 'sel-name' }, names[sel.kind]));
  if (sel.kind === 'clip') {
    const img = P.media[it.media]?.type === 'image';
    tb.append(
      tool('split', 'Belah', splitAt),
      tool('trimL', 'Potong awal', () => trimTo('l')),
      tool('trimR', 'Potong hujung', () => trimTo('r')),
      img ? null : tool('volume', 'Bunyi', () => clipAudioSheet(it)),
      img ? null : tool('speed', 'Laju', () => speedSheet(it)),
      tool('crop', 'Ubah bentuk', () => transformSheet(it)),
      tool('moveL', 'Alih kiri', () => moveClip(-1)),
      tool('moveR', 'Alih kanan', () => moveClip(1)),
      tool('copy', 'Salin', duplicate),
      tool('trash', 'Padam', removeSel, 'danger'));
  } else if (sel.kind === 'layer') {
    tb.append(
      tool('edit', 'Edit', () => (it.kind === 'text' ? textSheet(it) : imageSheet(it))),
      tool('trimL', 'Mula sini', () => trimTo('l')),
      tool('trimR', 'Tamat sini', () => trimTo('r')),
      ...(it.full ? [] : [tool('split', 'Belah', splitAt)]),
      tool('copy', 'Salin', duplicate),
      tool('trash', 'Padam', removeSel, 'danger'));
  } else if (sel.kind === 'cue') {
    tb.append(
      tool('edit', 'Edit', () => cueSheet(it)),
      tool('trimL', 'Mula sini', () => trimTo('l')),
      tool('trimR', 'Tamat sini', () => trimTo('r')),
      tool('style', 'Gaya sari kata', () => subsSheet()),
      tool('trash', 'Padam baris ini', removeSel, 'danger'),
      tool('trashAll', 'Padam semua sari kata', deleteAllSubs, 'danger'));
  } else if (sel.kind === 'music') {
    tb.append(
      tool('volume', 'Bunyi', () => musicSheet(it)),
      tool('split', 'Belah', splitAt),
      tool('trimL', 'Potong awal', () => trimTo('l')),
      tool('trimR', 'Potong hujung', () => trimTo('r')),
      tool('moveHere', 'Alih ke sini', moveHere),
      tool('trash', 'Padam', removeSel, 'danger'));
  }
}

// ---------------- helaian (sheet) ----------------
let sheetDirty = false, sheetOnClose = null, sheetSubject = null, syncers = [];
function openSheet(title, build, opts = {}) {
  const wasOpen = !$('#sheet').classList.contains('hidden'), keepDirty = wasOpen && sheetDirty;
  $('#sheetTitle').textContent = title;
  const body = $('#sheetBody'); body.innerHTML = ''; syncers = [];
  build(body);
  sheetSubject = opts.subject || null;
  $('#sheet').classList.toggle('compact', !!opts.compact);
  $('#sheet').classList.remove('hidden'); $('#sheetBack').classList.remove('hidden');
  sheetDirty = keepDirty; sheetOnClose = opts.onClose || null;
  if (player) player.subSample = !!opts.subSample;
  fitForSheet();
}
// Kecilkan pratonton supaya muat di atas helaian (hasil perubahan boleh dilihat terus)
function fitForSheet() {
  if (!player) return;
  const sh = $('#sheet'), ed = $('#editor');
  const open = P && ed && !ed.classList.contains('hidden') && !sh.classList.contains('hidden');
  $('#sheetBack').classList.toggle('see-through', !!open); sh.classList.toggle('over-ed', !!open);
  ed?.classList.toggle('sheet-open', !!open);
  const lim = open ? sh.getBoundingClientRect().top : null;
  if (player.limitBottom === lim) return;
  player.limitBottom = lim; player.resize();
}
new ResizeObserver(() => fitForSheet()).observe($('#sheet'));
$('#sheet').addEventListener('transitionend', () => fitForSheet());
function closeSheet(silent) {
  if (pickCb) endPick();
  if ($('#sheet').classList.contains('hidden')) return;
  $('#sheet').classList.add('hidden'); $('#sheetBack').classList.add('hidden');
  if (player) player.subSample = false;
  sheetSubject = null; syncers = [];
  fitForSheet();
  const f = sheetOnClose; sheetOnClose = null;
  if (silent) return;
  f?.();
  if (!P) return;
  if (sheetDirty) commit(); else refresh();
}
const dirty = (redraw = true) => { sheetDirty = true; if (redraw) player.draw(); };

function field(label, ...kids) { return el('div', { class: 'field' }, el('span', { class: 'flabel' }, label), ...kids); }
function chips(options, value, onPick) {
  const box = el('div', { class: 'chips' });
  const draw = v => { box.innerHTML = ''; for (const [val, lab] of options) box.append(el('button', { class: 'chip' + (val === v ? ' on' : ''), onclick: () => { onPick(val); draw(val); } }, lab)); };
  draw(value); return box;
}
// Selaraskan gelangsar dengan nilai terkini (selepas seret/cubit pada video)
function syncSheet() { for (const f of syncers) f(); }
function slider(min, max, step, value, fmt, onInput, get) {
  const v = el('span', { class: 'val' }, fmt(value));
  const r = el('input', { type: 'range', min, max, step, value });
  r.addEventListener('input', () => { const x = parseFloat(r.value); v.textContent = fmt(x); onInput(x); });
  if (get) syncers.push(() => { const x = get(); r.value = x; v.textContent = fmt(+r.value); });
  return el('div', { class: 'row' }, el('div', { class: 'grow' }, r), v);
}
function switchRow(label, checked, on) {
  const c = el('input', { type: 'checkbox' }); c.checked = !!checked;
  c.addEventListener('change', () => on(c.checked));
  return el('label', { class: 'switch' }, label, c);
}
const COLORS = ['#ffffff', '#111111', '#ffd400', '#ff2d78', '#ff3b30', '#22c55e', '#38bdf8', '#a855f7', '#ff9500'];
function colorRow(value, on) {
  const box = el('div', { class: 'chips' });
  const draw = v => { box.innerHTML = ''; for (const c of COLORS) box.append(el('button', { class: 'swatch' + (c === v ? ' on' : ''), style: `background:${c}`, 'aria-label': c, onclick: () => { on(c); draw(c); } })); };
  draw(value); return box;
}

// ---------- pemilih warna (grid, spektrum, hex, kelegapan, ambil dari video) ----------
const GRID = [
  ['#ffffff', '#d9d9d9', '#b3b3b3', '#8c8c8c', '#666666', '#404040', '#000000'],
  ['#ffd1dc', '#ffe0cc', '#fff5c2', '#d4f5d0', '#cceeff', '#d6e0ff', '#ead6ff'],
  ['#ff8aa8', '#ffb380', '#ffe866', '#8fe39a', '#7fd4ff', '#8fa8ff', '#c98aff'],
  ['#ff2d55', '#ff7a1a', '#ffd400', '#22c55e', '#1fb2ff', '#3a5bff', '#a03cff'],
  ['#c0002a', '#c94f00', '#b39200', '#0f7a35', '#0072b0', '#1a2fb3', '#6a00c4'],
];
function colorPicker(get, set, alpha) {
  // get() -> {color, a}; set(color, a)
  const box = el('div', { class: 'cpick' });
  const prev = el('div', { class: 'cprev' });
  const hex = el('input', { type: 'text', class: 'hex', maxlength: 7 });
  const nat = el('input', { type: 'color', class: 'native' });
  const upd = () => { const v = get(); prev.style.background = rgba(v.color, v.a ?? 1); hex.value = v.color.toUpperCase(); nat.value = v.color; grid.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.c === v.color.toLowerCase())); };
  const grid = el('div', { class: 'cgrid' });
  for (const row of GRID) for (const c of row) grid.append(el('button', { 'data-c': c, style: `background:${c}`, onclick: () => { set(c, get().a); upd(); } }));
  hex.addEventListener('change', () => { let v = hex.value.trim(); if (!v.startsWith('#')) v = '#' + v; if (/^#[0-9a-f]{6}$/i.test(v)) { set(v.toLowerCase(), get().a); } upd(); });
  nat.addEventListener('input', () => { set(nat.value, get().a); upd(); });
  const pickBtn = el('button', { class: 'chip', onclick: () => { toast('Sentuh video di atas untuk ambil warna', 3000); startPick(c => { set(c, get().a); upd(); }); } }, 'Ambil dari video');
  box.append(grid, el('div', { class: 'row' }, prev, hex, el('label', { class: 'chip natwrap' }, 'Spektrum', nat), pickBtn));
  if (alpha) box.append(field('Kelegapan', slider(0, 100, 1, Math.round((get().a ?? 1) * 100), x => x + '%', x => { set(get().color, x / 100); upd(); })));
  upd();
  return box;
}
let pickCb = null;
function startPick(cb) { pickCb = cb; $('#sheet').classList.add('peek'); $('#sheetBack').classList.add('hidden'); }
function endPick() { pickCb = null; $('#sheet').classList.remove('peek'); if (!$('#sheet').classList.contains('hidden')) $('#sheetBack').classList.remove('hidden'); }

function tabs(list, cur, onPick) {
  const box = el('div', { class: 'tabs' });
  for (const [id, lab] of list) box.append(el('button', { class: 'tab' + (id === cur ? ' on' : ''), onclick: () => onPick(id) }, lab));
  return box;
}

let textTab = 'teks', styleTab = 'pilihan';
function textSheet(L, focus) {
  normText(L);
  const title = L.wm ? 'Watermark' : 'Teks';
  openSheet(title, b => {
    const body = el('div', { class: 'tabbody' });
    const render = () => {
      body.innerHTML = '';
      b.querySelector('.tabs')?.replaceWith(tabs([['teks', 'Teks'], ['fon', 'Fon'], ['warna', 'Warna'], ['gaya', 'Gaya']], textTab, t => { textTab = t; render(); }));
      if (textTab === 'teks') {
        const ta = el('textarea', { rows: 2 }); ta.value = L.text;
        ta.addEventListener('input', () => { L.text = ta.value; dirty(); tl.render(); });
        body.append(field('Tulisan', ta));
        body.append(field('Gaya cepat', chips([['outline', 'Garis tepi'], ['shadow', 'Bayang'], ['box', 'Kotak'], ['band', 'Jalur hitam'], ['glow', 'Cahaya'], ['plain', 'Biasa'], ['wm', 'Watermark']], null, v => { applyPreset(L, v); dirty(); })));
        body.append(field('Saiz', slider(14, 220, 1, L.size, x => Math.round(x), x => { L.size = x; dirty(); }, () => L.size)));
        body.append(field('Putar', slider(-180, 180, 1, L.rot || 0, x => Math.round(x) + '°', x => { L.rot = x; dirty(); }, () => L.rot || 0)));
        body.append(field('Kedudukan', chips([['tl', '↖'], ['t', 'Atas'], ['tr', '↗'], ['c', 'Tengah'], ['b', 'Bawah']], null, v => {
          const pos = { tl: [0.21, 0.135], t: [0.5, 0.15], tr: [0.79, 0.135], c: [0.5, 0.5], b: [0.5, 0.8] }[v]; L.x = pos[0]; L.y = pos[1]; dirty();
        })), el('p', { class: 'note' }, 'Atau seret teks pada video. Dua jari untuk besar kecil dan pusing. Ketik dua kali pada teks untuk tukar tulisan.'));
        body.append(switchRow('Sepanjang video', L.full, v => { L.full = v; if (!v) { L.start = Math.max(0, Math.min(player.T, totalDur(P) - 1)); L.end = Math.min(totalDur(P), L.start + 3); } dirty(); tl.render(); }));
        if (L.wm) body.append(el('button', { class: 'chip', onclick: async () => { closeSheet(true); P.layers = P.layers.filter(x => x.id !== L.id); sel = null; await addImageLayer(true); } }, 'Guna gambar sebagai watermark'));
        if (focus) { focus = false; setTimeout(() => { ta.focus(); ta.select(); }, 250); }
      } else if (textTab === 'fon') {
        const g = el('div', { class: 'fontgrid' });
        for (const f of FONTS) g.append(el('button', { class: 'fontbtn' + (L.font === f.id ? ' on' : ''), style: `font-family:${f.css};font-weight:${f.weight}`, onclick: () => { L.font = f.id; dirty(); render(); } }, f.label));
        body.append(g);
      } else if (textTab === 'warna') {
        body.append(colorPicker(() => ({ color: L.color, a: L.opacity ?? 1 }), (c, a) => { L.color = c; L.opacity = a; dirty(); }, true));
      } else {
        body.append(tabs([['pilihan', 'Pilihan teks'], ['garis', 'Garis tepi'], ['bayang', 'Bayang'], ['cahaya', 'Cahaya'], ['latar', 'Warna latar']], styleTab, t => { styleTab = t; render(); }));
        if (styleTab === 'pilihan') {
          body.append(field('Jajaran', el('div', { class: 'row' },
            chips([['left', '⇤ Kiri'], ['center', '↔ Tengah'], ['right', 'Kanan ⇥']], L.align, v => { L.align = v; dirty(); }))));
          body.append(field('Menegak', chips([['top', '⤒ Atas'], ['middle', '↕ Tengah'], ['bottom', '⤓ Bawah']], L.valign, v => { L.valign = v; dirty(); })));
          const tg = (k, lab, st) => el('button', { class: 'chip big' + (L[k] ? ' on' : ''), style: st, onclick: e => { L[k] = !L[k]; e.currentTarget.classList.toggle('on', L[k]); dirty(); } }, lab);
          body.append(field('Hiasan', el('div', { class: 'btn-row' }, tg('underline', 'U', 'text-decoration:underline'), tg('italic', 'I', 'font-style:italic'), tg('bold', 'B', 'font-weight:900'))));
          body.append(field('Jarak huruf', slider(-10, 40, 1, L.letter || 0, x => String(x), x => { L.letter = x; dirty(); })));
          body.append(field('Jarak baris', slider(0.8, 2.5, 0.05, L.line || 1.2, x => x.toFixed(2), x => { L.line = x; dirty(); })));
        } else if (styleTab === 'garis') {
          body.append(switchRow('Hidupkan garis tepi', L.outline.on, v => { L.outline.on = v; dirty(); }));
          body.append(field('Tebal', slider(2, 40, 1, L.outline.width, x => String(x), x => { L.outline.width = x; L.outline.on = true; dirty(); })));
          body.append(colorPicker(() => ({ color: L.outline.color, a: 1 }), c => { L.outline.color = c; L.outline.on = true; dirty(); }, false));
        } else if (styleTab === 'bayang') {
          body.append(switchRow('Hidupkan bayang', L.shadow.on, v => { L.shadow.on = v; dirty(); }));
          body.append(field('Kabur', slider(0, 60, 1, L.shadow.blur, x => String(x), x => { L.shadow.blur = x; L.shadow.on = true; dirty(); })));
          body.append(field('Jarak', slider(0, 30, 1, L.shadow.dist, x => String(x), x => { L.shadow.dist = x; L.shadow.on = true; dirty(); })));
          body.append(colorPicker(() => ({ color: L.shadow.color, a: L.shadow.alpha }), (c, a) => { L.shadow.color = c; L.shadow.alpha = a; L.shadow.on = true; dirty(); }, true));
        } else if (styleTab === 'cahaya') {
          body.append(switchRow('Hidupkan cahaya', L.glow.on, v => { L.glow.on = v; dirty(); }));
          body.append(field('Saiz cahaya', slider(5, 80, 1, L.glow.size, x => String(x), x => { L.glow.size = x; L.glow.on = true; dirty(); })));
          body.append(colorPicker(() => ({ color: L.glow.color, a: 1 }), c => { L.glow.color = c; L.glow.on = true; dirty(); }, false));
        } else {
          body.append(switchRow('Hidupkan warna latar', L.bg.on, v => { L.bg.on = v; dirty(); }));
          body.append(switchRow('Latar penuh lebar', L.bg.full, v => { L.bg.full = v; L.bg.on = true; dirty(); }));
          body.append(colorPicker(() => ({ color: L.bg.color, a: L.bg.alpha }), (c, a) => { L.bg.color = c; L.bg.alpha = a; L.bg.on = true; dirty(); }, true));
        }
      }
    };
    b.append(el('div', { class: 'tabs' }), body);
    render();
  }, { subject: L.id });
}
function imageSheet(L) {
  const isV = L.kind === 'video';
  openSheet(L.wm ? 'Watermark gambar' : isV ? 'Video atas video' : 'Gambar', b => {
    b.append(field('Saiz', slider(3, 150, 1, Math.round(L.w * 100), x => x + '%', x => { L.w = x / 100; dirty(); }, () => Math.round(L.w * 100))));
    b.append(field('Kelegapan', slider(10, 100, 1, Math.round((L.opacity ?? 1) * 100), x => x + '%', x => { L.opacity = x / 100; dirty(); })));
    b.append(field('Putar', slider(-180, 180, 1, L.rot || 0, x => Math.round(x) + '°', x => { L.rot = x; dirty(); }, () => L.rot || 0)));
    b.append(el('div', { class: 'btn-row' }, el('button', { class: 'chip', onclick: () => { L.flipH = !L.flipH; dirty(); } }, '⇋ Terbalik'), el('button', { class: 'chip', onclick: () => { L.rot = 0; L.flipH = false; imageSheet(L); dirty(); } }, '↺ Set semula')));
    if (isV) b.append(field('Bunyi video ini', slider(0, 200, 5, Math.round((L.vol ?? 1) * 100), x => x + '%', x => { L.vol = x / 100; dirty(false); })));
    b.append(field('Kedudukan', chips([['tl', '↖'], ['t', 'Atas'], ['tr', '↗'], ['c', 'Tengah'], ['b', 'Bawah']], null, v => {
      const pos = { tl: [0.25, 0.16], t: [0.5, 0.18], tr: [0.75, 0.16], c: [0.5, 0.5], b: [0.5, 0.8] }[v]; L.x = pos[0]; L.y = pos[1]; dirty();
    })), el('p', { class: 'note' }, 'Atau seret pada video. Dua jari untuk besar kecil dan pusing.'));
    if (!isV) b.append(switchRow('Sepanjang video', L.full, v => { L.full = v; if (!v) { L.start = Math.max(0, Math.min(player.T, totalDur(P) - 1)); L.end = Math.min(totalDur(P), L.start + 3); } dirty(); tl.render(); }));
  }, { subject: L.id });
}
function overlaySheet() {
  if (needClips()) return;
  openSheet('Lapisan (overlay)', b => {
    b.append(el('div', { class: 'btn-row' },
      el('button', { class: 'big-btn', onclick: () => { closeSheet(true); addImageLayer(false); } }, 'Foto'),
      el('button', { class: 'big-btn', onclick: () => { closeSheet(true); addVideoLayer(); } }, 'Video')));
    b.append(el('p', { class: 'note' }, 'Foto atau video kecil di atas video utama (gambar dalam gambar).'));
  }, { compact: true });
}
async function addVideoLayer() {
  const fl = await pick('#pickClips'); if (!fl.length) return;
  const [m] = await probeMany(fl); if (!m) return;
  if (m.type === 'image') { P.media[m.id] = m; const T = player.T, tot = totalDur(P); const L = { id: uid(), kind: 'image', media: m.id, start: Math.min(T, tot - 0.5), end: Math.min(tot, T + 3), full: false, x: 0.5, y: 0.5, w: 0.5, opacity: 1 }; P.layers.push(L); sel = { kind: 'layer', id: L.id }; commit(); imageSheet(L); return; }
  if (m.type !== 'video') { toast('Pilih fail video.'); return; }
  P.media[m.id] = m;
  const T = Math.min(player.T, totalDur(P) - 0.5), tot = totalDur(P);
  const L = { id: uid(), kind: 'video', media: m.id, start: Math.max(0, T), end: Math.min(tot, Math.max(0, T) + m.duration), in: 0, x: 0.5, y: 0.32, w: 0.5, opacity: 1, vol: 1, rot: 0 };
  P.layers.push(L); sel = { kind: 'layer', id: L.id }; commit();
  makeThumbs(m, () => { });
  imageSheet(L);
}
function clipAudioSheet(c) {
  openSheet('Bunyi klip', b => {
    b.append(field('Kuat bunyi', slider(0, 200, 1, Math.round((c.vol ?? 1) * 100), x => String(Math.round(x)), x => { c.vol = x / 100; dirty(false); })));
    b.append(el('div', { class: 'btn-row' },
      el('button', { class: 'chip', onclick: () => { c.vol = 0; sheetDirty = true; clipAudioSheet(c); sheetDirty = true; } }, 'Senyap'),
      el('button', { class: 'chip', onclick: () => { c.vol = 1; sheetDirty = true; clipAudioSheet(c); sheetDirty = true; } }, '100%')));
    b.append(switchRow('Kuat perlahan di awal (fade in)', c.fadeIn, v => { c.fadeIn = v; dirty(false); }));
    b.append(switchRow('Perlahan di hujung (fade out)', c.fadeOut, v => { c.fadeOut = v; dirty(false); }));
    b.append(el('button', { class: 'chip', onclick: () => { closeSheet(); mixerSheet(); } }, 'Campur bunyi (semua)'));
  }, { onClose: () => tl.render() });
}
function mixerSheet() {
  if (needClips()) return;
  openSheet('Campur bunyi', b => {
    b.append(el('p', { class: 'note' }, 'Atur kuat bunyi setiap bahagian. 100 = asal.'));
    P.clips.forEach((c, i) => {
      const m = P.media[c.media]; if (m?.type !== 'video') return;
      b.append(field(`Klip ${i + 1}`, slider(0, 200, 1, Math.round((c.vol ?? 1) * 100), x => String(Math.round(x)), x => { c.vol = x / 100; dirty(false); })));
    });
    for (const L of P.layers.filter(l => l.kind === 'video')) b.append(field(`Video atas: ${P.media[L.media]?.name || ''}`, slider(0, 200, 1, Math.round((L.vol ?? 1) * 100), x => String(Math.round(x)), x => { L.vol = x / 100; dirty(false); })));
    for (const mu of P.music) b.append(field(`Muzik: ${P.media[mu.media]?.name || ''}`, slider(0, 200, 1, Math.round((mu.vol ?? 1) * 100), x => String(Math.round(x)), x => { mu.vol = x / 100; dirty(false); })));
  }, { onClose: () => tl.render() });
}
function tfOf(c) { if (!c.tf) c.tf = {}; return c.tf; }
function transformSheet(c) {
  const tf = tfOf(c);
  openSheet('Ubah bentuk', b => {
    b.append(el('div', { class: 'gridbtn' },
      el('button', { class: 'gbtn', onclick: () => cropSheet(c) }, el('span', {}, '⛶'), 'Crop & Putar'),
      el('button', { class: 'gbtn' + (tf.fit === 'fill' ? ' on' : ''), onclick: async () => { await smartFill(c); dirty(); transformSheet(c); sheetDirty = true; } }, el('span', {}, '⬛'), 'Isi skrin'),
      el('button', { class: 'gbtn' + (tf.fit !== 'fill' ? ' on' : ''), onclick: () => { tf.fit = 'fit'; delete tf.box; tf.zoom = 1; tf.px = tf.py = 0; dirty(); transformSheet(c); sheetDirty = true; } }, el('span', {}, '▣'), 'Muat'),
      el('button', { class: 'gbtn' + (tf.flipH ? ' on' : ''), onclick: () => { tf.flipH = !tf.flipH; dirty(); transformSheet(c); sheetDirty = true; } }, el('span', {}, '⇋'), 'Terbalik ↔'),
      el('button', { class: 'gbtn' + (tf.flipV ? ' on' : ''), onclick: () => { tf.flipV = !tf.flipV; dirty(); transformSheet(c); sheetDirty = true; } }, el('span', {}, '⇵'), 'Terbalik ↕'),
      el('button', { class: 'gbtn', onclick: () => { c.tf = {}; dirty(); transformSheet(c); sheetDirty = true; } }, el('span', {}, '↺'), 'Set semula')));
    b.append(field('Zum', slider(50, 400, 1, Math.round((tf.zoom || 1) * 100), x => x + '%', x => { tf.zoom = x / 100; dirty(); })));
    b.append(field('Gerak zum perlahan (Pan & Zoom)', chips([[null, 'Tiada'], ['in', 'Zum masuk'], ['out', 'Zum keluar']], tf.kb || null, v => { tf.kb = v; dirty(); })));
    b.append(el('p', { class: 'note' }, 'Seret video untuk alih. Dua jari untuk zum.'));
  });
}
let cropTab = 'saiz';
function cropSheet(c) {
  const tf = tfOf(c);
  openSheet('Crop & Putar', b => {
    b.append(tabs([['saiz', 'Saiz'], ['putar', 'Putar']], cropTab, t => { cropTab = t; cropSheet(c); sheetDirty = true; }));
    if (cropTab === 'saiz') {
      b.append(el('div', { class: 'gridbtn' }, ...[[null, 'Asal', '▢'], ['9:16', '9:16', '▯'], ['1:1', '1:1', '□'], ['4:5', '4:5', '▯'], ['16:9', '16:9', '▭'], ['4:3', '4:3', '▭']].map(([v, lab, ic]) =>
        el('button', { class: 'gbtn' + ((tf.crop || null) === v ? ' on' : ''), onclick: () => { tf.crop = v; tf.cx = tf.cy = 0; dirty(); cropSheet(c); sheetDirty = true; } }, el('span', {}, ic), lab))));
      if (tf.crop) {
        b.append(field('Alih kawasan crop (kiri/kanan)', slider(-100, 100, 1, Math.round((tf.cx || 0) * 100), x => String(x), x => { tf.cx = x / 100; dirty(); })));
        b.append(field('Alih kawasan crop (atas/bawah)', slider(-100, 100, 1, Math.round((tf.cy || 0) * 100), x => String(x), x => { tf.cy = x / 100; dirty(); })));
      }
    } else {
      b.append(field('Putar halus', slider(-15, 15, 0.1, tf.rot || 0, x => x.toFixed(1) + '°', x => { tf.rot = Math.abs(x) < 0.15 ? 0 : x; dirty(); })));
      b.append(el('div', { class: 'btn-row' },
        el('button', { class: 'chip', onclick: () => { tf.r90 = ((tf.r90 || 0) + 270) % 360; delete tf.box; dirty(); } }, '⟲ 90°'),
        el('button', { class: 'chip', onclick: () => { tf.r90 = ((tf.r90 || 0) + 90) % 360; delete tf.box; dirty(); } }, '⟳ 90°')));
    }
    b.append(el('button', { class: 'chip', onclick: () => { delete tf.crop; delete tf.cx; delete tf.cy; delete tf.rot; delete tf.r90; dirty(); cropSheet(c); sheetDirty = true; } }, '↺ Set semula'));
  });
}
function speedSheet(c) {
  openSheet('Laju klip', b => {
    b.append(chips([[0.25, '0.25x'], [0.5, '0.5x'], [0.75, '0.75x'], [1, '1x'], [1.25, '1.25x'], [1.5, '1.5x'], [2, '2x'], [3, '3x'], [4, '4x']], c.speed || 1, v => { c.speed = v; dirty(false); tl.render(); player.setProject(P); $('#tTotal').textContent = fmtTime(totalDur(P)); }));
    b.append(el('p', { class: 'note' }, 'Suara kekal nada asal (tidak jadi suara tikus).'));
  }, { compact: true });
}
function volumeSheet(c, title) {
  openSheet(title, b => {
    b.append(field('Kuat bunyi', slider(0, 200, 5, Math.round((c.vol ?? 1) * 100), x => x + '%', x => { c.vol = x / 100; dirty(false); })));
    b.append(el('div', { class: 'btn-row' },
      el('button', { class: 'chip', onclick: () => { c.vol = 0; volumeSheet(c, title); sheetDirty = true; } }, 'Senyap'),
      el('button', { class: 'chip', onclick: () => { c.vol = 1; volumeSheet(c, title); sheetDirty = true; } }, '100%')));
  }, { compact: true, onClose: () => tl.render() });
}
function musicSheet(mu) {
  const m = P.media[mu.media];
  openSheet('Muzik', b => {
    b.append(el('p', { class: 'note' }, m?.name || ''));
    b.append(field('Kuat bunyi muzik', slider(0, 200, 5, Math.round((mu.vol ?? 1) * 100), x => x + '%', x => { mu.vol = x / 100; dirty(false); })));
    b.append(switchRow('Kuat perlahan di awal', mu.fadeIn, v => { mu.fadeIn = v; dirty(false); }));
    b.append(switchRow('Perlahan di hujung', mu.fadeOut, v => { mu.fadeOut = v; dirty(false); }));
    const vc = P.clips.length ? P.clips : [];
    if (vc.length) b.append(el('button', { class: 'chip', onclick: () => { for (const c of P.clips) c.vol = 0; sheetDirty = true; toast('Bunyi semua klip video disenyapkan'); } }, 'Senyapkan bunyi semua klip video'));
  }, { compact: false });
}
function cueSheet(c) {
  openSheet('Edit sari kata', b => {
    const ta = el('textarea', { rows: 3 }); ta.value = c.text;
    ta.addEventListener('input', () => { c.text = ta.value; dirty(); });
    b.append(field('Tulisan', ta));
    const lab = el('span', { class: 'val', style: 'min-width:150px;text-align:center' });
    const upd = () => { lab.textContent = `${fmtTime(c.start)} → ${fmtTime(c.end)}`; };
    upd();
    const nud = (k, d) => () => { c[k] = Math.max(0, +(c[k] + d).toFixed(3)); if (c.end <= c.start) c.end = c.start + 0.1; upd(); dirty(); tl.render(); };
    b.append(field('Masa', el('div', { class: 'row' }, lab)));
    b.append(el('div', { class: 'btn-row' }, el('button', { class: 'chip', onclick: nud('start', -0.1) }, 'Mula −0.1'), el('button', { class: 'chip', onclick: nud('start', 0.1) }, 'Mula +0.1')));
    b.append(el('div', { class: 'btn-row' }, el('button', { class: 'chip', onclick: nud('end', -0.1) }, 'Tamat −0.1'), el('button', { class: 'chip', onclick: nud('end', 0.1) }, 'Tamat +0.1')));
  }, { subSample: true, subject: 'subs', onClose: () => P.subs.cues.sort((a, b) => a.start - b.start) });
}
async function deleteAllSubs() {
  const n = P.subs.cues.length; if (!n) return;
  if (!(await askConfirm(`Padam semua ${n} baris sari kata?`, 'Boleh tekan Buat asal jika tersilap.', 'Padam semua'))) return;
  closeSheet(true);
  P.subs.cues = []; if (sel?.kind === 'cue') sel = null;
  commit(); toast('Semua sari kata dipadam');
}
function subsSheet() {
  if (needClips()) return;
  const S = P.subs;
  openSheet('Sari kata (.srt)', b => {
    if (!S.cues.length) {
      b.append(el('p', { class: 'note' }, 'Masukkan fail .srt. Sari kata akan keluar dengan gaya jalur hitam, tulisan putih (Roboto), sama macam contoh awak.'));
      b.append(el('button', { class: 'big-btn primary', onclick: async () => { closeSheet(true); await importSrt(true); if (P.subs.cues.length) subsSheet(); } }, 'Pilih fail .srt'));
      return;
    }
    b.append(el('p', { class: 'note' }, `${S.cues.length} baris${S.name ? ' · ' + S.name : ''}`));
    b.append(el('div', { class: 'btn-row' },
      el('button', { class: 'chip', onclick: async () => { closeSheet(true); await importSrt(true); subsSheet(); } }, 'Tukar fail .srt'),
      el('button', { class: 'chip', style: 'color:#ff8a8a', onclick: deleteAllSubs }, 'Padam semua sari kata')));
    b.append(switchRow('Tunjuk sari kata', S.on, v => { S.on = v; dirty(); tl.render(); }));
    b.append(field('Saiz tulisan', slider(28, 100, 1, S.style.size, x => Math.round(x) + (x === 52 ? ' (asal)' : ''), x => { S.style.size = x; dirty(); }, () => S.style.size)));
    b.append(field('Kedudukan (tinggi rendah)', slider(40, 99, 0.5, +(S.style.bottom * 100).toFixed(1), x => (Math.abs(x - 73.2) < 0.3 ? 'asal' : x.toFixed(0) + '%'), x => { S.style.bottom = x / 100; dirty(); }, () => +(S.style.bottom * 100).toFixed(1))));
    b.append(el('p', { class: 'note' }, 'Atau seret sari kata pada video untuk alih tinggi rendah. Dua jari untuk besar kecil.'));
    b.append(field('Kegelapan jalur', slider(0, 100, 1, Math.round(S.style.alpha * 100), x => x + '%', x => { S.style.alpha = x / 100; dirty(); })));
    b.append(field('Baris paling banyak', chips([[2, '2 baris'], [3, '3 baris']], S.style.lines || 3, v => { S.style.lines = v; dirty(); })));
    b.append(field('Fon', chips(FONTS.slice(0, 4).map(f => [f.id, f.label]), S.style.font, v => { S.style.font = v; dirty(); })));
    b.append(el('button', { class: 'chip', onclick: () => { S.style = { ...SUB_DEFAULT }; subsSheet(); dirty(); } }, '↺ Kembali ke gaya asal'));
    const off = el('span', { class: 'val', style: 'min-width:80px' }, '0.0 s'); let shift = 0;
    const sh = d => () => { shift += d; for (const c of S.cues) { c.start = Math.max(0, c.start + d); c.end = Math.max(c.start + 0.05, c.end + d); } off.textContent = (shift > 0 ? '+' : '') + shift.toFixed(1) + ' s'; dirty(); tl.render(); };
    b.append(field('Anjak semua masa', el('div', { class: 'row' }, el('div', { class: 'btn-row grow' },
      el('button', { class: 'chip', onclick: sh(-1) }, '−1s'), el('button', { class: 'chip', onclick: sh(-0.1) }, '−0.1'),
      el('button', { class: 'chip', onclick: sh(0.1) }, '+0.1'), el('button', { class: 'chip', onclick: sh(1) }, '+1s')), off)));
    const list = el('div', { class: 'cue-list' });
    const cur = cueAt(S.cues, player.T);
    for (const c of S.cues) list.append(el('button', { class: 'cue' + (cur && cur.id === c.id ? ' on' : ''), onclick: () => { player.seek(c.start + 0.01); tl.setTime(player.T); sel = { kind: 'cue', id: c.id }; closeSheet(); } }, el('b', {}, fmtTime(c.start)), c.text.replace(/\n/g, ' ')));
    b.append(field('Senarai (tekan untuk pergi)', list));
    b.append(el('div', { class: 'btn-row' },
      el('button', { class: 'chip', onclick: () => { const a = el('a', { href: URL.createObjectURL(new Blob([toSrt(S.cues)], { type: 'application/x-subrip' })), download: (S.name || 'sari-kata.srt').replace(/(\.srt)?$/i, '_edit.srt') }); a.click(); } }, '⬇ Simpan .srt')));
  }, { subSample: true, subject: 'subs' });
}
function projectSheet() {
  openSheet('Projek', b => {
    const inp = el('input', { type: 'text', value: P.name });
    inp.addEventListener('input', () => { P.name = inp.value.trim() || 'Projek'; $('#edName').textContent = P.name; sheetDirty = true; });
    b.append(field('Nama projek', inp));
    const ar = P.w / P.h;
    b.append(field('Bentuk video', chips([['9:16', '9:16 (TikTok/Short)'], ['16:9', '16:9 (YouTube)'], ['1:1', '1:1'], ['4:5', '4:5']], Math.abs(ar - 9 / 16) < 0.02 ? '9:16' : Math.abs(ar - 16 / 9) < 0.02 ? '16:9' : Math.abs(ar - 1) < 0.02 ? '1:1' : Math.abs(ar - 0.8) < 0.02 ? '4:5' : null, v => {
      const sz = { '9:16': [1080, 1920], '16:9': [1920, 1080], '1:1': [1080, 1080], '4:5': [1080, 1350] }[v];
      P.w = sz[0]; P.h = sz[1]; sheetDirty = true; player.setProject(P);
    })), el('p', { class: 'note' }, `Saiz sekarang: ${P.w} x ${P.h}. Video yang tidak sama bentuk akan ada tepi hitam.`));
    b.append(el('p', { class: 'note' }, `Panjang: ${fmtTime(totalDur(P))} · ${P.clips.length} klip · ${P.layers.length} teks/gambar · ${P.subs.cues.length} sari kata · ${P.music.length} muzik`));
  });
}
function relinkSheet(missing) {
  openSheet('Pilih semula fail', b => {
    b.append(el('p', { class: 'note' }, 'Untuk sambung edit, pilih semula fail ini dari telefon (fail yang sama):'));
    for (const m of missing) b.append(el('div', { class: 'cue' }, el('b', {}, m.type === 'audio' ? 'Audio' : m.type === 'image' ? 'Gambar' : 'Video'), m.name));
    b.append(el('button', {
      class: 'big-btn primary', onclick: async () => {
        const fl = await pick('#pickRelink'); let n = 0;
        for (const f of fl) {
          let m = missing.find(x => !files.has(x.id) && matchFile(x, f)) || missing.find(x => !files.has(x.id) && x.name === f.name);
          // satu fail tinggal dan satu dipilih: terima walaupun nama berubah
          const left1 = missing.filter(x => !files.has(x.id));
          if (!m && fl.length === 1 && left1.length === 1) m = left1[0];
          if (!m) continue;
          files.set(m.id, f); forgetUrl(m.id); n++; keepFile(m, f);
          if (m.type === 'image') bitmaps.set(m.id, await loadBitmap(f));
          makeThumbs(m, throttle(() => tl.render(), 400)).then(() => { tl.render(); persist(); });
        }
        const left = missing.filter(x => !files.has(x.id));
        toast(left.length ? `${n} fail dijumpai. ${left.length} lagi belum.` : 'Semua fail dijumpai');
        if (left.length) relinkSheet(left); else closeSheet();
        refresh();
      }
    }, 'Pilih fail'));
  });
}

// ---------------- tetapan ----------------
function fmtBytes(b) { return b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(b / 1e6)) + ' MB'; }
function settingsSheet() {
  openSheet('Tetapan', b => {
    const set = (k, v) => { S0[k] = v; saveSet(); };
    b.append(el('h4', { class: 'set-h' }, 'Projek baru'));
    b.append(field('Bentuk video', chips([['auto', 'Ikut video'], ['9:16', '9:16'], ['16:9', '16:9'], ['1:1', '1:1'], ['4:5', '4:5']], S0.size, v => set('size', v))));
    b.append(switchRow('Penuhkan skrin secara automatik', S0.autoFill, v => set('autoFill', v)));
    b.append(el('h4', { class: 'set-h' }, 'Simpan video'));
    b.append(field('Resolusi', chips([['auto', 'Automatik'], [1080, '1080p'], [720, '720p']], S0.exRes, v => set('exRes', v))));
    b.append(field('Kualiti', chips([['auto', 'Automatik'], ['high', 'Tinggi'], ['std', 'Biasa']], S0.exQ, v => set('exQ', v))));
    b.append(field('Bingkai sesaat', chips([['auto', 'Automatik'], [30, '30 fps'], [60, '60 fps']], S0.exFps, v => set('exFps', v))));
    b.append(el('h4', { class: 'set-h' }, 'Teks'));
    const wm = el('input', { type: 'text', value: S0.wmText }); wm.addEventListener('input', () => set('wmText', wm.value.trim() || SET_DEFAULT.wmText));
    b.append(field('Tulisan watermark', wm));
    const fs = el('select', { class: 'sel' }, ...FONTS.map(f => { const o = el('option', { value: f[0] }, f[1]); if (f[0] === S0.font) o.selected = true; return o; }));
    fs.addEventListener('change', () => set('font', fs.value));
    b.append(field('Fon teks baru', fs));
    b.append(el('h4', { class: 'set-h' }, 'Storan'));
    const st = el('p', { class: 'note' }, 'Mengira…');
    navigator.storage?.estimate?.().then(e => { st.textContent = `Digunakan ${fmtBytes(e.usage || 0)} · ruang bebas ${fmtBytes((e.quota || 0) - (e.usage || 0))}`; }).catch(() => { st.textContent = 'Tidak dapat dikira.'; });
    b.append(st);
    b.append(el('button', { class: 'chip', onclick: async () => {
      if (!(await askConfirm('Kosongkan cache?', 'Fail sementara dan salinan app dibuang. Projek awak tidak dipadam.', 'Kosongkan'))) return;
      try { for (const k of await caches.keys()) await caches.delete(k); } catch { }
      await clearOutput();
      toast('Cache dikosongkan'); settingsSheet();
    } }, 'Kosongkan cache'));
    if (storeOk) {
      const sv = el('p', { class: 'note' }, 'Fail video yang disimpan dalam app: mengira…');
      storedBytes().then(n => { sv.textContent = `Fail video yang disimpan dalam app: ${fmtBytes(n)}. Projek dibuka semula tanpa perlu pilih fail.`; });
      b.append(sv);
      b.append(el('button', { class: 'chip', onclick: async () => {
        if (!(await askConfirm('Buang fail video yang disimpan?', 'Projek tidak dipadam, tetapi bila dibuka nanti awak perlu pilih fail video sekali lagi.', 'Buang'))) return;
        await saveQ; await dropMedia(await storedIds());
        toast('Fail video tersimpan dibuang'); settingsSheet();
      } }, 'Buang fail video tersimpan'));
    }
    b.append(el('h4', { class: 'set-h' }, 'Kemas kini'));
    const vs = el('p', { class: 'note' }, `Versi ${APP_VERSION}`);
    b.append(vs);
    b.append(el('button', { class: 'big-btn primary', onclick: () => checkUpdate(vs) }, 'Semak kemas kini'));
    b.append(el('h4', { class: 'set-h' }, 'Tentang'));
    b.append(el('p', { class: 'note' }, 'VeloCut: edit video terus dalam telefon. Semua video diproses dalam telefon ini dan tiada apa dimuat naik.'));
  });
}
const verNum = v => String(v).split('.').map(x => parseInt(x) || 0).reduce((a, x) => a * 1000 + x, 0);
async function checkUpdate(out) {
  out.textContent = 'Menyemak…';
  let v;
  try { v = (await (await fetch('version.json?t=' + Date.now(), { cache: 'no-store' })).json()).version; }
  catch { out.textContent = `Versi ${APP_VERSION} · tidak dapat menyemak. Semak internet.`; return; }
  if (verNum(v) <= verNum(APP_VERSION)) { out.textContent = `Versi ${APP_VERSION} · awak dah guna versi terkini.`; return; }
  out.textContent = `Versi baru ${v} ada. Sedang kemas kini…`;
  try { const r = await navigator.serviceWorker?.getRegistration(); await r?.update(); } catch { }
  try { for (const k of await caches.keys()) await caches.delete(k); } catch { }
  setTimeout(() => location.reload(), 600);
}
// semak senyap bila app dibuka: beritahu jika ada versi baru
async function quietUpdateCheck() {
  try {
    const v = (await (await fetch('version.json?t=' + Date.now(), { cache: 'no-store' })).json()).version;
    if (verNum(v) > verNum(APP_VERSION)) toast(`Versi baru ${v} ada. Buka Tetapan > Semak kemas kini.`, 6000);
  } catch { }
}

// ---------------- simpan video ----------------
let abortCtl = null, lastUrl = null;
function exportSheet() {
  if (needClips()) return;
  const missing = Object.values(P.media).filter(m => !files.has(m.id) && (P.clips.some(c => c.media === m.id) || P.music.some(c => c.media === m.id) || P.layers.some(c => c.media === m.id)));
  if (missing.length) { relinkSheet(missing); return; }
  const long = Math.max(P.w, P.h), short = Math.min(P.w, P.h);
  const maxFps = Math.max(...P.clips.map(c => P.media[c.media]?.fps || 30));
  const o = { res: short >= 1000 ? 1080 : 720, q: totalDur(P) > 600 ? 'std' : 'high', fps: maxFps > 45 ? 60 : 30, name: P.name.replace(/[\\/:*?"<>|]+/g, '').trim() || 'VeloCut' };
  if (S0.exRes === 720 || (S0.exRes === 1080 && short >= 1000)) o.res = S0.exRes;
  if (S0.exQ !== 'auto') o.q = S0.exQ;
  if (S0.exFps !== 'auto') o.fps = S0.exFps;
  openSheet('Simpan video', b => {
    const est = el('p', { class: 'note' });
    const dims = () => { const s = Math.min(1, o.res / short); return [Math.round(P.w * s / 2) * 2, Math.round(P.h * s / 2) * 2]; };
    const rate = () => { const [w, h] = dims(); const px = w * h; const base = o.q === 'high' ? 6e6 : 3.5e6; return Math.round(base * (px / (1080 * 1920)) ** 0.75 * (o.fps / 30) ** 0.6); };
    const upd = async () => {
      const [w, h] = dims(); const mb = (rate() + 160000) * totalDur(P) / 8 / 1e6;
      const s = await storageInfo();
      est.textContent = `${w} x ${h}, ${o.fps} fps · anggaran ${mb < 1000 ? Math.round(mb) + ' MB' : (mb / 1000).toFixed(1) + ' GB'}` + (s && s.free < mb * 1e6 * 1.2 ? ' · ⚠ ruang telefon mungkin tidak cukup' : '');
    };
    const ops = [];
    if (short >= 1000) ops.push([1080, '1080p (jelas)']);
    ops.push([720, '720p (fail kecil)']);
    if (short < 700) ops.unshift([short, `${short}p (asal)`]);
    b.append(field('Resolusi', chips(ops, o.res, v => { o.res = v; upd(); })));
    b.append(field('Kualiti', chips([['high', 'Tinggi'], ['std', 'Biasa']], o.q, v => { o.q = v; upd(); })));
    b.append(field('Bingkai sesaat', chips([[30, '30 fps'], [60, '60 fps']], o.fps, v => { o.fps = v; upd(); })));
    const nm = el('input', { type: 'text', value: o.name }); nm.addEventListener('input', () => { o.name = nm.value; });
    b.append(field('Nama fail', nm));
    b.append(est); upd();
    b.append(el('button', { class: 'big-btn primary', onclick: () => { closeSheet(true); const [w, h] = dims(); runExport({ W: w, H: h, fps: o.fps, bitrate: rate() }, (o.name.trim() || 'VeloCut').replace(/[\\/:*?"<>|]+/g, '') + '.mp4'); } }, '⬇ Mula simpan'));
  });
}
async function runExport(opts, name) {
  player.pause();
  const sup = await checkSupport(opts.W, opts.H, opts.fps);
  if (sup) { await askConfirm('Tidak dapat simpan', sup, 'OK', true); return; }
  const v = $('#exportView'); v.classList.remove('hidden');
  $('#exDone').classList.add('hidden'); v.querySelector('.ex-card').classList.remove('hidden');
  $('#exTitle').textContent = 'Sedang simpan video…'; $('#exPct').textContent = '0%'; $('#exBar').style.width = '0';
  $('#exEta').textContent = 'Mengira masa…';
  if (lastUrl) { URL.revokeObjectURL(lastUrl); lastUrl = null; $('#exVideo').removeAttribute('src'); }
  let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch { }
  abortCtl = new AbortController();
  window.onbeforeunload = () => 'Video sedang disimpan';
  try {
    const r = await exportVideo(P, opts, pr => {
      const pct = Math.floor(pr.frac * 100);
      $('#exPct').textContent = pct + '%'; $('#exBar').style.width = (pr.frac * 100).toFixed(1) + '%';
      if (pr.eta != null) $('#exEta').textContent = `Lebih kurang ${pr.eta > 90 ? Math.ceil(pr.eta / 60) + ' minit' : Math.ceil(pr.eta) + ' saat'} lagi`;
    }, abortCtl.signal);
    lastUrl = URL.createObjectURL(r.file);
    v.querySelector('.ex-card').classList.add('hidden'); $('#exDone').classList.remove('hidden');
    $('#exVideo').src = lastUrl;
    const mb = r.file.size / 1e6;
    $('#exInfo').textContent = `${name} · ${mb < 1000 ? mb.toFixed(1) + ' MB' : (mb / 1000).toFixed(2) + ' GB'} · siap dalam ${fmtTime(r.seconds, false)}`;
    const a = $('#exDownload'); a.href = lastUrl; a.download = name;
    a.onclick = async ev => {
      const dl = window.claude?.use ? await window.claude.use('downloads').catch(() => null) : null;
      if (!dl) return; // pautan biasa
      ev.preventDefault();
      try { await dl.save({ filename: name, data: r.file }); toast('Disimpan'); }
      catch (e) { toast(e?.code === 'declined' ? 'Tidak disimpan' : e?.code === 'too_large' ? 'Fail terlalu besar di sini. Buka VeloCut dalam Chrome.' : 'Tidak dapat simpan di sini: ' + (e?.code || e), 5000); }
    };
    $('#exShare').classList.toggle('hidden', !navigator.canShare || !!window.claude);
    $('#exShare').onclick = async () => {
      const f = new File([r.file], name, { type: 'video/mp4' });
      try {
        if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f], title: name });
        else toast('Telefon tidak benarkan kongsi fail ini. Guna "Simpan ke telefon".', 4000);
      } catch (e) { if (e.name !== 'AbortError') toast('Kongsi tidak berjaya. Guna "Simpan ke telefon".', 4000); }
    };
  } catch (e) {
    console.error(e);
    v.classList.add('hidden');
    if (e.name === 'QuotaExceededError') askConfirm('Ruang simpanan tidak cukup', 'Kosongkan ruang telefon (padam fail lama), atau pilih 720p / kualiti Biasa, kemudian cuba lagi.', 'OK', true);
    else if (e.name !== 'AbortError') askConfirm('Video tidak dapat disimpan', (e.message || String(e)) + '. Cuba pilih 720p, atau tutup app lain dan cuba lagi.', 'OK', true);
    else toast('Dibatalkan');
  } finally {
    window.onbeforeunload = null; lock?.release?.().catch(() => { }); abortCtl = null;
  }
}

// ---------------- sentuhan pada pratonton ----------------
// Ketik untuk pilih, seret untuk alih, dua jari untuk besar kecil dan pusing, ketik dua kali untuk edit.
function setupStageTouch() {
  const cv = $('#preview'); const pts = new Map(); let g = null; let lastTap = { t: 0, id: null };
  const toCanvas = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
  const sheetOpen = () => !$('#sheet').classList.contains('hidden');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const hitTest = (x, y) => {
    const pad = 12 * cv.width / Math.max(1, cv.getBoundingClientRect().width);
    for (const b of [...player.boxes].reverse()) {
      let px = x, py = y;
      if (b.rot) { const a = -b.rot * Math.PI / 180, dx = x - b.cx, dy = y - b.cy; px = b.cx + dx * Math.cos(a) - dy * Math.sin(a); py = b.cy + dx * Math.sin(a) + dy * Math.cos(a); }
      if (px >= b.x - pad && px <= b.x + b.w + pad && py >= b.y - pad && py <= b.y + b.h + pad) return b;
    }
    return null;
  };
  const twoFinger = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]), ang: Math.atan2(b[1] - a[1], b[0] - a[0]) }; };
  const resetOrigin = () => {
    const [p] = pts.values(); g.x0 = p[0]; g.y0 = p[1]; g.d0 = 0;
    if (g.subs) g.b0 = P.subs.style.bottom;
    else if (g.clip) { g.lx = g.clip.tf.px || 0; g.ly = g.clip.tf.py || 0; }
    else { g.lx = g.L.x; g.ly = g.L.y; }
  };
  const openEditor = h => {
    if (h.id === 'subs') { const c = P.subs.cues.find(c => c.id === h.cue); if (c) cueSheet(c); return; }
    const L = P.layers.find(l => l.id === h.id); if (!L) return;
    if (L.kind === 'text') { textTab = 'teks'; textSheet(L, true); } else imageSheet(L);
  };
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('pointerdown', e => {
    if (pickCb) {
      const [x, y] = toCanvas(e);
      const d = cv.getContext('2d').getImageData(Math.max(0, Math.min(cv.width - 1, Math.round(x))), Math.max(0, Math.min(cv.height - 1, Math.round(y))), 1, 1).data;
      const hx = '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
      const cb = pickCb; endPick(); cb(hx); toast('Warna diambil ' + hx.toUpperCase()); return;
    }
    if (!P) return;
    e.preventDefault();
    cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, toCanvas(e));
    if (pts.size === 1) {
      const [x, y] = pts.get(e.pointerId);
      const hit = hitTest(x, y);
      const subj = hit ? hit.id : null;
      if (sheetOpen()) {
        // Panel terbuka: hanya item dalam video boleh disentuh; item lain tutup panel dahulu
        if (!hit) { g = null; return; }
        if (sheetSubject !== subj) closeSheet();
      }
      if (hit && player.playing) player.pause();
      if (hit && hit.id === 'subs') {
        if (!(sel?.kind === 'cue' && sel.id === hit.cue)) { sel = { kind: 'cue', id: hit.cue }; refresh(); }
        g = { subs: true, hit, x0: x, y0: y, b0: P.subs.style.bottom, moved: false };
      } else if (hit) {
        const L = P.layers.find(l => l.id === hit.id);
        if (!L) { g = null; return; }
        if (!(sel?.kind === 'layer' && sel.id === L.id)) { sel = { kind: 'layer', id: L.id }; refresh(); }
        g = { L, hit, x0: x, y0: y, lx: L.x, ly: L.y, moved: false };
      } else if (sel?.kind === 'clip' && !player.playing) {
        const c = P.clips.find(x => x.id === sel.id); const tf = tfOf(c);
        g = { clip: c, x0: x, y0: y, lx: tf.px || 0, ly: tf.py || 0, moved: false };
      }
      else { g = null; lastTap = { t: 0, id: null }; if (player.playing) player.pause(); else if (sel) { sel = null; refresh(); } else player.play(); }
    } else if (pts.size === 2 && g) {
      const f = twoFinger(); g.d0 = f.d; g.a0 = f.ang; g.moved = true;
      if (g.subs) g.s0 = P.subs.style.size;
      else if (g.clip) g.s0 = g.clip.tf.zoom || 1;
      else { g.s0 = g.L.kind === 'text' ? g.L.size : g.L.w; g.r0 = g.L.rot || 0; }
    }
  });
  cv.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, toCanvas(e));
    if (!g) return;
    if (pts.size >= 2 && g.d0) {
      const t = twoFinger(); const f = t.d / g.d0;
      if (g.subs) P.subs.style.size = clamp(Math.round(g.s0 * f), 28, 100);
      else if (g.clip) g.clip.tf.zoom = clamp(g.s0 * f, 0.3, 5);
      else {
        if (g.L.kind === 'text') g.L.size = clamp(Math.round(g.s0 * f), 10, 300); else g.L.w = clamp(g.s0 * f, 0.03, 1.5);
        let r = g.r0 + (t.ang - g.a0) * 180 / Math.PI;
        r = ((r + 540) % 360) - 180;
        for (const s of [-180, -90, 0, 90, 180]) if (Math.abs(r - s) < 5) r = s;
        g.L.rot = Math.round(r) === -180 ? 180 : Math.round(r);
      }
      player.draw(); return;
    }
    const [x, y] = pts.get(e.pointerId);
    if (Math.abs(x - g.x0) + Math.abs(y - g.y0) > 6 * cv.width / Math.max(1, cv.getBoundingClientRect().width)) g.moved = true;
    if (!g.moved) return;
    if (g.subs) {
      let b = g.b0 + (y - g.y0) / cv.height;
      if (Math.abs(b - SUB_DEFAULT.bottom) < 0.008) b = SUB_DEFAULT.bottom;
      P.subs.style.bottom = clamp(b, 0.40, 0.99);
      player.draw(); return;
    }
    if (g.clip) {
      g.clip.tf.px = g.lx + (x - g.x0) / cv.width; g.clip.tf.py = g.ly + (y - g.y0) / cv.height;
      if (Math.abs(g.clip.tf.px) < 0.012) g.clip.tf.px = 0; if (Math.abs(g.clip.tf.py) < 0.008) g.clip.tf.py = 0;
      player.draw(); return;
    }
    let nx = g.lx + (x - g.x0) / cv.width, ny = g.ly + (y - g.y0) / cv.height;
    if (Math.abs(nx - 0.5) < 0.015) nx = 0.5;
    if (Math.abs(ny - 0.5) < 0.01) ny = 0.5;
    g.L.x = clamp(nx, -0.2, 1.2); g.L.y = clamp(ny, -0.2, 1.2);
    player.draw();
  });
  const up = e => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size === 0 && g) {
      const done = g; g = null;
      if (done.moved) {
        lastTap = { t: 0, id: null };
        if (sheetOpen()) { sheetDirty = true; syncSheet(); } else commit();
      } else if (done.hit) {
        const now = performance.now();
        if (lastTap.id === done.hit.id && now - lastTap.t < 380) { lastTap = { t: 0, id: null }; openEditor(done.hit); }
        else lastTap = { t: now, id: done.hit.id };
      }
    } else if (pts.size === 1 && g) resetOrigin();
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
}

// ---------------- mula ----------------
async function main() {
  await loadFonts('./fonts/');
  player = new Player($('#preview'), $('#mediaHost'));
  tl = new Timeline($('#timeline'));
  const dbg = /[?&]semak\b/.test(location.search);
  player.onTime = t => {
    $('#tNow').textContent = fmtTime(t) + (dbg ? ' [' + (player.actx?.state || '-') + ' ' + player.main.nodes.size + ' ' + (player.main.played || 0) + ']' : '');
    if (player.playing) tl.setTime(t);
  };
  // semakan sahaja (?semak): tekan masa untuk lompat 5 minit ke depan
  if (dbg) $('#tNow').addEventListener('click', e => { const t = e.shiftKey ? 7 : (player.T + 300) % Math.max(1, player.total); if (player.playing) player.seek(t); else { player.seek(t); tl.setTime(t); } });
  player.onState = on => { $('#btnPlay').textContent = on ? '❚❚' : '▶'; };
  tl.onSeek = t => { if (player.playing) player.pause(); player.seek(t); };
  tl.onSelect = s => { sel = s; refresh(); };
  tl.onEdit = onTlEdit; tl.onEditEnd = onTlEditEnd;
  $('#tlScroll').addEventListener('pointerdown', () => { if (player.playing) player.pause(); });
  $('#btnPlay').onclick = () => (player.playing ? player.pause() : player.play());
  $('#btnNew').onclick = newProjectFlow;
  $('#btnSettings').onclick = settingsSheet;
  setTimeout(quietUpdateCheck, 3000);
  $('#btnBack').onclick = () => { if (hasH) history.back(); else showHome(); };
  $('#btnUndo').onclick = undo; $('#btnRedo').onclick = redo;
  $('#btnExport').onclick = exportSheet;
  $('#zoomIn').onclick = () => tl.setZoom(1.6); $('#zoomOut').onclick = () => tl.setZoom(1 / 1.6);
  $('#sheetClose').onclick = () => closeSheet(); $('#sheetBack').onclick = () => closeSheet();
  $('#edName').onclick = projectSheet;
  $('#exCancel').onclick = () => abortCtl?.abort();
  $('#exClose').onclick = () => { $('#exportView').classList.add('hidden'); $('#exVideo').pause(); };
  window.addEventListener('resize', () => player.resize());
  window.addEventListener('popstate', () => {
    if (!$('#sheet').classList.contains('hidden')) { closeSheet(); pushH(); return; }
    if (!$('#exportView').classList.contains('hidden')) { if (abortCtl) { pushH(); return; } $('#exportView').classList.add('hidden'); pushH(); return; }
    if (P) showHome();
  });
  setupStageTouch();
  clearOutput();
  setTimeout(() => { saveQ = saveQ.then(cleanStored); }, 8000);
  showHome();
  if ('serviceWorker' in navigator && location.protocol === 'https:') (()=>({catch(){}}))||navigator.serviceWorker.register('sw.js').catch(() => { });
  window.__vc = { get P() { return P; }, player, tl, get sel() { return sel; } };
}
main();
