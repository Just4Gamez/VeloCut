// VeloCut: garis masa (klip, teks, gambar, sari kata, muzik).
import { clipDur, totalDur, lanes, fmtTime } from './model.js';
import { thumbAt, files } from './media.js';

const H_CLIP = 56, H_ROW = 30, GAP = 6;

export class Timeline {
  constructor(root) {
    this.root = root;
    this.scroll = root.querySelector('#tlScroll');
    this.inner = root.querySelector('#tlInner');
    this.ruler = root.querySelector('#tlRuler');
    this.tracks = root.querySelector('#tlTracks');
    this.pps = 30; this.p = null; this.sel = null; this.T = 0;
    this.onSeek = () => { }; this.onSelect = () => { }; this.onEdit = () => { }; this.onEditEnd = () => { };
    this.expect = null;
    this.scroll.addEventListener('scroll', () => {
      const sl = this.scroll.scrollLeft;
      if (this.expect != null && Math.abs(sl - this.expect) < 1.5) { this.expect = null; return; }
      this.expect = null;
      this.T = sl / this.pps;
      this.onSeek(this.T, true);
    }, { passive: true });
    this.tracks.addEventListener('click', e => {
      const it = e.target.closest('.item');
      if (!it) { this.onSelect(null); return; }
      this.onSelect({ kind: it.dataset.kind, id: it.dataset.id });
    });
    this.ruler.addEventListener('click', () => this.onSelect(null));
    this.setupDrag();
    new ResizeObserver(() => this.render()).observe(this.scroll);
  }
  get pad() { return Math.round(this.scroll.clientWidth / 2); }
  setZoom(f) {
    const T = this.T;
    this.pps = Math.max(0.5, Math.min(400, this.pps * f));
    this.render(); this.setTime(T);
  }
  fitZoom() {
    if (!this.p) return;
    const tot = Math.max(1, totalDur(this.p));
    this.pps = Math.max(0.5, Math.min(120, (this.scroll.clientWidth * 1.6) / tot));
  }
  setTime(t) {
    this.T = t;
    const want = t * this.pps;
    if (Math.abs(this.scroll.scrollLeft - want) < 0.5) return;
    this.scroll.scrollLeft = want;
    // peristiwa scroll dari kod ini sendiri diabaikan
    this.expect = this.scroll.scrollLeft;
  }
  x(t) { return this.pad + t * this.pps; }

  render() {
    const p = this.p; if (!p) return;
    const pad = this.pad, total = totalDur(p), pps = this.pps;
    const width = pad * 2 + total * pps;
    this.inner.style.width = width + 'px';
    // pembaris
    const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find(s => s * pps >= 70) || 1200;
    let rh = '';
    for (let t = 0; t <= total + 1e-6; t += step) rh += `<span style="left:${this.x(t)}px">${fmtTime(t, step < 1)}</span><i style="left:${this.x(t)}px"></i>`;
    this.ruler.innerHTML = rh;
    let html = '', y = 0;
    const sel = this.sel;
    const isSel = (k, id) => sel && sel.kind === k && sel.id === id;
    const H = '<div class="handle l">‹</div><div class="handle r">›</div>';
    // klip utama
    let t = 0;
    html += `<div class="track" style="height:${H_CLIP}px">`;
    p.clips.forEach((c, i) => {
      const d = clipDur(c), w = Math.max(6, d * pps), m = p.media[c.media];
      const tw = Math.max(36, Math.round(H_CLIP * 0.6), w / 600);
      const n = Math.max(1, Math.ceil(w / tw));
      let strip = '';
      for (let k = 0; k < n; k++) {
        const st = c.in + ((k + 0.5) * tw / pps) * (c.speed || 1);
        const u = thumbAt(c.media, Math.min(st, c.out));
        strip += `<div style="width:${tw}px;${u ? `background-image:url(${u})` : ''}"></div>`;
      }
      const sp = (c.speed || 1) !== 1 ? ` ${c.speed}x` : '';
      const mute = (c.vol ?? 1) === 0 ? ' · senyap' : '';
      const miss = !files.has(c.media) ? ' ⚠ pilih semula fail' : '';
      html += `<div class="item clip${isSel('clip', c.id) ? ' sel' : ''}" data-kind="clip" data-id="${c.id}" style="left:${this.x(t)}px;width:${w}px;height:${H_CLIP}px">
        <div class="strip">${strip}</div><span class="badge">${fmtTime(d, true)}${sp}${mute}${miss}</span>${H}</div>`;
      t += d;
    });
    if (!p.clips.length) html += `<div class="add-hint" style="left:${pad + 8}px;top:18px">Tiada klip lagi</div>`;
    html += '</div>';
    // teks & gambar
    if (p.layers.length) {
      const L = lanes(p.layers, a => a.full ? 0 : a.start, a => a.full ? total : a.end);
      html += `<div class="track" style="height:${L.count * (H_ROW + 4)}px">`;
      for (const a of p.layers) {
        const s = a.full ? 0 : a.start, e = a.full ? total : a.end;
        const lane = L.map.get(a.id);
        const label = a.kind === 'text' ? 'T  ' + esc(a.text.replace(/\n/g, ' ')) : a.kind === 'video' ? 'Video' : 'Gambar';
        html += `<div class="item ${a.kind}${isSel('layer', a.id) ? ' sel' : ''}" data-kind="layer" data-id="${a.id}" style="left:${this.x(s)}px;width:${Math.max(8, (e - s) * pps)}px;height:${H_ROW}px;top:${lane * (H_ROW + 4)}px"><span class="lbl">${a.full ? '★ ' : ''}${label}</span>${a.full ? '' : H}</div>`;
      }
      html += '</div>';
    }
    // sari kata
    if (p.subs.cues.length) {
      html += `<div class="track" style="height:${H_ROW}px;opacity:${p.subs.on ? 1 : 0.4}">`;
      for (const c of p.subs.cues) {
        const w = (c.end - c.start) * pps;
        html += `<div class="item sub${isSel('cue', c.id) ? ' sel' : ''}" data-kind="cue" data-id="${c.id}" style="left:${this.x(c.start)}px;width:${Math.max(3, w)}px;height:${H_ROW}px">${w > 30 ? `<span class="lbl">${esc(c.text.replace(/\n/g, ' '))}</span>` : ''}${H}</div>`;
      }
      html += '</div>';
    }
    // muzik
    if (p.music.length) {
      const L = lanes(p.music, a => a.start, a => a.start + a.out - a.in);
      html += `<div class="track" style="height:${L.count * (H_ROW + 4)}px">`;
      for (const a of p.music) {
        const lane = L.map.get(a.id), m = p.media[a.media];
        html += `<div class="item music${isSel('music', a.id) ? ' sel' : ''}" data-kind="music" data-id="${a.id}" style="left:${this.x(a.start)}px;width:${Math.max(8, (a.out - a.in) * pps)}px;height:${H_ROW}px;top:${lane * (H_ROW + 4)}px"><span class="lbl">♪ ${esc(m ? m.name : 'Muzik')}</span>${H}</div>`;
      }
      html += '</div>';
    }
    if (this.snapAt != null) html += `<div class="snap-line" style="left:${this.x(this.snapAt)}px"></div>`;
    this.tracks.innerHTML = html;
    this.root.style.setProperty('--tl-h', Math.min(260, Math.max(150, 20 + this.tracks.scrollHeight + 50)) + 'px');
    this.inner.style.width = width + 'px';
  }

  // seret pemegang (potong) dan seret item terpilih (alih)
  setupDrag() {
    let drag = null;
    this.tracks.addEventListener('pointerdown', e => {
      const h = e.target.closest('.handle');
      const it = e.target.closest('.item');
      if (!it || !it.classList.contains('sel')) return;
      const kind = it.dataset.kind;
      if (!h && kind === 'clip') return; // klip dialih guna butang
      if (!h && it.querySelector('.handle') === null && kind === 'layer') return; // lapisan sepanjang video
      if (drag) end();
      drag = { kind, id: it.dataset.id, side: h ? (h.classList.contains('l') ? 'l' : 'r') : 'm', x0: e.clientX, pid: e.pointerId, moved: false };
      // Tangkap pada trek (bukan item), sebab item dilukis semula semasa diseret.
      // Tanpa ini, angkat jari boleh tidak dikesan dan masa sari kata berubah lagi kemudian.
      try { this.tracks.setPointerCapture(e.pointerId); } catch { }
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
      e.preventDefault();
    });
    const move = e => {
      if (!drag || e.pointerId !== drag.pid) return;
      const dt = (e.clientX - drag.x0) / this.pps;
      if (Math.abs(e.clientX - drag.x0) > 3) drag.moved = true;
      if (drag.moved) this.onEdit(drag.kind, drag.id, drag.side, dt);
    };
    const end = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      const d = drag; drag = null;
      if (d) { if (d.moved) this.onEditEnd(d.kind, d.id); else this.onEditCancel?.(); }
    };
    const up = e => { if (drag && e.pointerId === drag.pid) end(); };
  }
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
