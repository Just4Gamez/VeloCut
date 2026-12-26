// VeloCut: lukis lapisan (sari kata, teks, gambar) di atas bingkai.
// Fungsi yang sama dipakai untuk pratonton dan untuk simpan video, supaya hasil sama.

export const FONTS = [
  // id, label, family, weight, file
  ['Roboto', 'Roboto', 'VC Roboto', 400, 'Roboto-Regular'],
  ['RobotoBold', 'Roboto Tebal', 'VC Roboto', 700, 'Roboto-Bold'],
  ['Poppins', 'Poppins', 'VC Poppins', 700, 'Poppins-Bold'],
  ['Inter', 'Inter Black', 'VC Inter', 900, 'Inter-Black'],
  ['LatoBold', 'Lato Bold', 'VC Lato', 700, 'LatoBold'],
  ['GreatVibes', 'Great Vibes', 'VC GreatVibes', 400, 'GreatVibes'],
  ['DancingScript', 'Dancing Script', 'VC DancingScript', 700, 'DancingScript'],
  ['Pacifico', 'Pacifico', 'VC Pacifico', 400, 'Pacifico'],
  ['LeagueScript', 'League Script', 'VC LeagueScript', 400, 'LeagueScript'],
  ['Redressed', 'Redressed', 'VC Redressed', 400, 'Redressed'],
  ['Bevan', 'Bevan', 'VC Bevan', 400, 'Bevan'],
  ['Creepster', 'Creepster', 'VC Creepster', 400, 'Creepster'],
  ['Knewave', 'Knewave', 'VC Knewave', 400, 'Knewave'],
  ['LeagueGothic', 'League Gothic', 'VC LeagueGothic', 400, 'LeagueGothic'],
  ['LindenHill', 'Linden Hill', 'VC LindenHill', 400, 'LindenHill'],
  ['Orbitron', 'Orbitron Bold', 'VC Orbitron', 700, 'Orbitron'],
  ['RalewayThin', 'Raleway Thin', 'VC RalewayThin', 100, 'RalewayThin'],
  ['Sniglet', 'Sniglet', 'VC Sniglet', 800, 'Sniglet'],
  ['SortsMillGoudy', 'Sorts Mill Goudy', 'VC SortsMillGoudy', 400, 'SortsMillGoudy'],
  ['LuckiestGuy', 'Luckiest Guy', 'VC LuckiestGuy', 400, 'LuckiestGuy'],
  ['Bangers', 'Bangers', 'VC Bangers', 400, 'Bangers'],
  ['Anton', 'Anton', 'VC Anton', 400, 'Anton'],
  ['Bebas', 'Bebas Neue', 'VC Bebas', 400, 'BebasNeue'],
].map(([id, label, fam, weight, file]) => ({ id, label, fam, css: `"${fam}"`, weight, file }));
const FALLBACK = ', "Noto Sans", "Noto Sans CJK KR", "Noto Sans KR", "Noto Sans Thai", "Noto Sans Devanagari", "Noto Naskh Arabic", sans-serif';
export function fontCss(id, px, bold = false, italic = false) {
  const f = FONTS.find(x => x.id === id) || FONTS[0];
  return `${italic ? 'italic ' : ''}${bold ? Math.max(700, f.weight) : f.weight} ${px}px ${f.css}${FALLBACK}`;
}

export async function loadFonts(base = './fonts/') {
  await Promise.all(FONTS.map(async f => {
    try {
      const ff = new FontFace(f.fam, `url(${base}${f.file}.woff2)`, { weight: String(f.weight) });
      await ff.load();
      document.fonts.add(ff);
    } catch (e) { console.warn('font', f.file, e); }
  }));
}

// ---------- pemecah baris ----------
let segmenter = null;
try { segmenter = new Intl.Segmenter(undefined, { granularity: 'word' }); } catch { }
function tokens(text) {
  if (segmenter) return Array.from(segmenter.segment(text), s => s.segment);
  return text.split(/(\s+)/).filter(Boolean);
}
function splitLong(ctx, tok, maxW) {
  // pecah perkataan yang terlalu panjang ikut huruf (grafem)
  let gs;
  try { gs = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(tok), s => s.segment); }
  catch { gs = Array.from(tok); }
  const out = []; let cur = '';
  for (const g of gs) {
    if (cur && ctx.measureText(cur + g).width > maxW) { out.push(cur); cur = g; } else cur += g;
  }
  if (cur) out.push(cur);
  return out;
}
// Bahagi teks kepada k baris seimbang (lebar paling panjang sekecil mungkin).
function balanced(ctx, toks, k) {
  const n = toks.length;
  const W = (i, j) => ctx.measureText(toks.slice(i, j).join('').trim()).width;
  // dp[c][i] = lebar maksimum terbaik untuk toks[i..] dengan c baris
  const memo = new Map();
  function best(i, c) {
    const key = i * 64 + c;
    if (memo.has(key)) return memo.get(key);
    let r;
    if (c === 1) r = { w: W(i, n), cuts: [] };
    else {
      r = { w: Infinity, cuts: [] };
      for (let j = i + 1; j < n; j++) {
        if (/^\s+$/.test(toks[j - 1]) && j < n) { /* boleh potong selepas ruang */ }
        const a = W(i, j);
        if (a >= r.w) break;
        const b = best(j, c - 1);
        const m = Math.max(a, b.w);
        if (m < r.w) r = { w: m, cuts: [j, ...b.cuts] };
      }
    }
    memo.set(key, r);
    return r;
  }
  if (n <= 1) return { w: W(0, n), lines: [toks.join('').trim()] };
  const r = best(0, Math.min(k, n));
  const lines = []; let s = 0;
  for (const c of [...r.cuts, n]) { const l = toks.slice(s, c).join('').trim(); if (l) lines.push(l); s = c; }
  return { w: r.w, lines };
}
// Susun teks dalam lebar maxW. Pecahan baris asal dikekalkan jika muat.
const wrapCache = new Map();
export function wrapText(ctx, text, maxW, maxLines = 2) {
  const key = ctx.font + '|' + Math.round(maxW) + '|' + maxLines + '|' + text;
  let r = wrapCache.get(key);
  if (r) return r;
  r = wrapTextRaw(ctx, text, maxW, maxLines);
  if (wrapCache.size > 2000) wrapCache.clear();
  wrapCache.set(key, r);
  return r;
}
function wrapTextRaw(ctx, text, maxW, maxLines) {
  const raw = text.split('\n').map(s => s.trim()).filter(Boolean);
  if (!raw.length) return [];
  if (raw.length <= maxLines && raw.every(l => ctx.measureText(l).width <= maxW)) return raw;
  // susun semula setiap baris asal; jika jumlah melebihi had, gabung semua
  const wrapOne = (t, lim) => {
    let toks = [];
    for (const tk of tokens(t)) {
      if (!/^\s+$/.test(tk) && ctx.measureText(tk).width > maxW) toks.push(...splitLong(ctx, tk, maxW));
      else toks.push(tk);
    }
    for (let k = 1; k <= 40; k++) {
      const b = balanced(ctx, toks, k);
      if (b.w <= maxW + 0.5) return b.lines;
    }
    return [t];
  };
  let out = [];
  for (const l of raw) out.push(...wrapOne(l, 1));
  if (out.length > maxLines) out = wrapOne(raw.join(' '), maxLines);
  return out;
}

// ---------- sari kata gaya jalur hitam ----------
// Ukuran asal dari contoh Honey (1080x1920): fon 52px, jarak baris 69px,
// jalur bawah y=1406, alfa 0.64, lebar teks maks 800px.
export const SUB_DEFAULT = { size: 52, bottom: 1406 / 1920, alpha: 0.64, font: 'Roboto', color: '#ffffff', lines: 3 };

export function unitOf(W, H) { return Math.min(W, H) / 1080; }

export function layoutSub(ctx, W, H, text, style) {
  const u = unitOf(W, H);
  let fs = style.size * u;
  const maxW = Math.min(800 * u * (style.size / 52), W - 60 * u);
  let lines;
  const maxL = style.lines || 3; // sari kata panjang boleh jadi 3 baris supaya tulisan tidak mengecil
  for (let tries = 0; tries < 8; tries++) {
    ctx.font = fontCss(style.font, fs);
    lines = wrapText(ctx, text, maxW, maxL);
    if (lines.length <= maxL) break;
    fs *= 0.93; // kecilkan sedikit supaya muat
  }
  ctx.font = fontCss(style.font, fs);
  const pitch = fs * 69 / 52, padBot = fs * 17 / 52, padTop = fs * 18 / 52, cap = fs * 0.711;
  const bandBottom = Math.round(style.bottom * H);
  const baseLast = bandBottom - padBot;
  const baseFirst = baseLast - (lines.length - 1) * pitch;
  const bandTop = Math.round(baseFirst - cap - padTop);
  return { fs, lines, pitch, baseFirst, bandTop, bandBottom };
}

export function drawSub(ctx, W, H, text, style) {
  if (!text) return null;
  const L = layoutSub(ctx, W, H, text, style);
  if (!L.lines.length) return null;
  ctx.save();
  ctx.fillStyle = `rgba(0,0,0,${style.alpha})`;
  ctx.fillRect(0, L.bandTop, W, L.bandBottom - L.bandTop);
  ctx.font = fontCss(style.font, L.fs);
  ctx.fillStyle = style.color || '#fff';
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  L.lines.forEach((l, i) => ctx.fillText(l, W / 2, L.baseFirst + i * L.pitch));
  ctx.restore();
  return { x: 0, y: L.bandTop, w: W, h: L.bandBottom - L.bandTop };
}

// ---------- lapisan teks ----------
// Gaya teks: warna, garis tepi, bayang, cahaya, latar (boleh penuh lebar), jajaran, jarak huruf/baris.
export const TEXT_DEFAULT = {
  font: 'Poppins', size: 72, color: '#ffffff', opacity: 1,
  align: 'center', valign: 'middle', bold: false, italic: false, underline: false, letter: 0, line: 1.2,
  outline: { on: true, color: '#000000', width: 14 },
  shadow: { on: false, color: '#000000', alpha: 0.65, blur: 18, dist: 7 },
  glow: { on: false, color: '#ffd400', size: 30 },
  bg: { on: false, color: '#000000', alpha: 0.5, full: false },
};
export const PRESETS = {
  outline: { outline: { on: true, color: '#000000', width: 14 }, shadow: { on: false }, glow: { on: false }, bg: { on: false } },
  shadow: { outline: { on: false }, shadow: { on: true, color: '#000000', alpha: 0.65, blur: 18, dist: 7 }, glow: { on: false }, bg: { on: false } },
  box: { outline: { on: false }, shadow: { on: false }, glow: { on: false }, bg: { on: true, color: '#000000', alpha: 0.6, full: false } },
  band: { font: 'Roboto', size: 52, color: '#ffffff', outline: { on: false }, shadow: { on: false }, glow: { on: false }, bg: { on: true, color: '#000000', alpha: 0.64, full: true } },
  glow: { outline: { on: false }, shadow: { on: false }, glow: { on: true, color: '#ff2d78', size: 35 }, bg: { on: false } },
  plain: { outline: { on: false }, shadow: { on: false }, glow: { on: false }, bg: { on: false } },
  wm: { font: 'Inter', color: '#ffffff', opacity: 0.78, outline: { on: false }, shadow: { on: true, color: '#000000', alpha: 0.45, blur: 12, dist: 6 }, glow: { on: false }, bg: { on: false } },
};
export function applyPreset(L, name) {
  const p = PRESETS[name]; if (!p) return;
  for (const [k, v] of Object.entries(p)) L[k] = (v && typeof v === 'object') ? { ...(TEXT_DEFAULT[k] || {}), ...(L[k] || {}), ...v } : v;
}
// tukar lapisan versi lama (style: '...') ke bentuk baru
export function normText(L) {
  for (const [k, v] of Object.entries(TEXT_DEFAULT)) {
    if (L[k] === undefined) L[k] = (v && typeof v === 'object') ? { ...v } : v;
  }
  if (L.style) { const st = L.style; delete L.style; applyPreset(L, st === 'wm' ? 'wm' : st); if (st === 'band') { L.font = L.font || 'Roboto'; } }
  return L;
}
function rgba(hex, a) {
  const h = (hex || '#000000').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
export { rgba };

export function drawTextLayer(ctx, W, H, L) {
  normText(L);
  const u = unitOf(W, H);
  const fs = L.size * u;
  ctx.save();
  ctx.font = fontCss(L.font, fs, L.bold, L.italic);
  try { ctx.letterSpacing = (L.letter * u) + 'px'; } catch { }
  const maxW = W - 60 * u;
  const lines = wrapText(ctx, L.text || '', maxW, 99);
  if (!lines.length) { ctx.restore(); return null; }
  const pitch = fs * (L.line || 1.2);
  const widths = lines.map(l => ctx.measureText(l).width);
  const bw = Math.max(...widths), bh = pitch * lines.length;
  const ax = L.x * W, ay = L.y * H;
  if (L.rot) { ctx.translate(ax, ay); ctx.rotate(L.rot * Math.PI / 180); ctx.translate(-ax, -ay); }
  const left = L.align === 'left' ? ax : L.align === 'right' ? ax - bw : ax - bw / 2;
  const top = L.valign === 'top' ? ay : L.valign === 'bottom' ? ay - bh : ay - bh / 2;
  const lx = i => L.align === 'left' ? left : L.align === 'right' ? left + bw - widths[i] : left + (bw - widths[i]) / 2;
  const ly = i => top + pitch * (i + 0.5);
  ctx.globalAlpha = L.opacity ?? 1;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const padX = fs * 0.35, padY = fs * 0.18;
  let box = { x: left - fs * 0.1, y: top - fs * 0.05, w: bw + fs * 0.2, h: bh + fs * 0.1 };
  if (L.bg.on) {
    ctx.fillStyle = rgba(L.bg.color, L.bg.alpha);
    if (L.bg.full) { ctx.fillRect(0, top - padY, W, bh + 2 * padY); box = { x: 0, y: top - padY, w: W, h: bh + 2 * padY }; }
    else { roundRect(ctx, left - padX, top - padY, bw + 2 * padX, bh + 2 * padY, fs * 0.22); box = { x: left - padX, y: top - padY, w: bw + 2 * padX, h: bh + 2 * padY }; }
  }
  const each = f => lines.forEach((l, i) => f(l, lx(i), ly(i), widths[i]));
  if (L.glow.on) {
    ctx.save(); ctx.shadowColor = L.glow.color; ctx.shadowBlur = fs * L.glow.size / 100; ctx.fillStyle = L.glow.color;
    each((l, x, y) => { ctx.fillText(l, x, y); ctx.fillText(l, x, y); });
    ctx.restore();
  }
  if (L.shadow.on) {
    ctx.save(); ctx.shadowColor = rgba(L.shadow.color, L.shadow.alpha);
    ctx.shadowBlur = fs * L.shadow.blur / 100; ctx.shadowOffsetX = fs * L.shadow.dist / 100 * 0.7; ctx.shadowOffsetY = fs * L.shadow.dist / 100;
    ctx.fillStyle = L.color; each((l, x, y) => ctx.fillText(l, x, y));
    if (L.outline.on) { ctx.lineWidth = Math.max(1, fs * L.outline.width / 100); ctx.lineJoin = 'round'; ctx.strokeStyle = L.outline.color; each((l, x, y) => ctx.strokeText(l, x, y)); }
    ctx.restore();
  }
  if (L.outline.on) {
    ctx.lineJoin = 'round'; ctx.miterLimit = 2;
    ctx.lineWidth = Math.max(1, fs * L.outline.width / 100);
    ctx.strokeStyle = L.outline.color;
    each((l, x, y) => ctx.strokeText(l, x, y));
  }
  ctx.fillStyle = L.color || '#fff';
  each((l, x, y) => ctx.fillText(l, x, y));
  if (L.underline) {
    each((l, x, y, w) => { const t = Math.max(1, fs * 0.06); if (L.outline.on) { ctx.fillStyle = L.outline.color; ctx.fillRect(x - t, y + fs * 0.42 - t, w + 2 * t, t * 3); ctx.fillStyle = L.color; } ctx.fillRect(x, y + fs * 0.42, w, t); });
  }
  ctx.restore();
  return { ...box, rot: L.rot || 0, cx: ax, cy: ay };
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
  ctx.fill();
}

// lapisan gambar / video: {x, y (tengah 0..1), w (pecahan lebar kanvas), opacity, rot, flipH}
export function drawMediaLayer(ctx, W, H, L, m) {
  if (!m || !m.src) return null;
  const r = (((m.rot || 0) % 360) + 360) % 360;
  const ew = r % 180 ? m.h : m.w, eh = r % 180 ? m.w : m.h;
  const w = L.w * W, h = w * (eh / ew);
  const cx = L.x * W, cy = L.y * H;
  ctx.save(); ctx.globalAlpha = L.opacity ?? 1;
  ctx.translate(cx, cy);
  if (L.rot) ctx.rotate(L.rot * Math.PI / 180);
  if (L.flipH) ctx.scale(-1, 1);
  ctx.rotate(r * Math.PI / 180);
  const s = w / ew;
  ctx.drawImage(m.src, -m.w * s / 2, -m.h * s / 2, m.w * s, m.h * s);
  ctx.restore();
  return { x: cx - w / 2, y: cy - h / 2, w, h, rot: L.rot || 0, cx, cy };
}

export function layerActive(L, t, total) {
  if (L.full) return t >= 0 && t < total;
  return t >= L.start && t < L.end;
}

// Lukis semua lapisan pada masa t. media(L) -> {src,w,h,rot} untuk gambar/video. Pulangkan kotak untuk sentuhan.
export function drawLayers(ctx, W, H, project, t, media, total, opts = {}) {
  const boxes = [];
  for (const L of project.layers) {
    if (!layerActive(L, t, total)) continue;
    let b = null;
    if (L.kind === 'text') b = drawTextLayer(ctx, W, H, L);
    else b = drawMediaLayer(ctx, W, H, L, media(L, t));
    if (b) boxes.push({ id: L.id, ...b });
  }
  const subs = project.subs;
  if (subs && subs.on && subs.cues.length) {
    let c = cueAt(subs.cues, t);
    if (!c && opts.subSample) c = subs.cues.find(x => x.start >= t) || subs.cues[subs.cues.length - 1];
    if (c) { const b = drawSub(ctx, W, H, c.text, subs.style); if (b) boxes.push({ id: 'subs', cue: c.id, ...b }); }
  }
  return boxes;
}

export function cueAt(cues, t) {
  // cues disusun ikut masa mula
  let lo = 0, hi = cues.length - 1, found = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (cues[m].start <= t) { found = m; lo = m + 1; } else hi = m - 1; }
  for (let i = found; i >= 0 && i >= found - 3; i--) if (t >= cues[i].start && t < cues[i].end) return cues[i];
  return null;
}

// Lukis bingkai klip utama dengan ubahan (muat/isi, potong nisbah, putar, terbalik, zum, alih).
// src: imej; sw,sh: saiz sumber sebelum putaran; metaRot: putaran dari fail (darjah).
export const ASPECTS = { '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5, '16:9': 16 / 9, '4:3': 4 / 3, '3:4': 3 / 4 };
export function drawClip(ctx, W, H, src, sw, sh, metaRot, tf, prog = 0) {
  tf = tf || {};
  const r = ((((metaRot || 0) + (tf.r90 || 0)) % 360) + 360) % 360;
  const ew = r % 180 ? sh : sw, eh = r % 180 ? sw : sh;
  // kawasan video sebenar (buang jalur hitam), hanya bila tiada putaran 90°
  const B = tf.box && !((tf.r90 || 0) % 360) ? tf.box : null;
  const bx = B ? B.x * ew : 0, by = B ? B.y * eh : 0, bw = B ? B.w * ew : ew, bh = B ? B.h * eh : eh;
  let cw = bw, ch = bh;
  const a = tf.crop ? ASPECTS[tf.crop] : null;
  if (a) { if (bw / bh > a) cw = bh * a; else ch = bw / a; }
  const ox = (bx + bw / 2 - ew / 2) + (bw - cw) / 2 * (tf.cx || 0), oy = (by + bh / 2 - eh / 2) + (bh - ch) / 2 * (tf.cy || 0);
  const base = tf.fit === 'fill' ? Math.max(W / cw, H / ch) : Math.min(W / cw, H / ch);
  let z = tf.zoom || 1;
  if (tf.kb === 'in') z *= 1 + 0.15 * prog; else if (tf.kb === 'out') z *= 1.15 - 0.15 * prog;
  const s = base * z;
  ctx.save();
  ctx.translate(W / 2 + (tf.px || 0) * W, H / 2 + (tf.py || 0) * H);
  if (tf.rot) ctx.rotate(tf.rot * Math.PI / 180);
  ctx.scale(tf.flipH ? -1 : 1, tf.flipV ? -1 : 1);
  if (a || B) { ctx.beginPath(); ctx.rect(-cw * s / 2, -ch * s / 2, cw * s, ch * s); ctx.clip(); }
  ctx.translate(-ox * s, -oy * s);
  ctx.rotate(r * Math.PI / 180);
  ctx.drawImage(src, -sw * s / 2, -sh * s / 2, sw * s, sh * s);
  ctx.restore();
}
export function drawContain(ctx, W, H, src, sw, sh) { drawClip(ctx, W, H, src, sw, sh, 0, null); }
