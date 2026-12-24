// VeloCut: baca maklumat fail (video, gambar, audio) dan buat gambar kecil.
import { Input, BlobSource, ALL_FORMATS, CanvasSink } from 'mediabunny';
import { uid } from './model.js';

export const files = new Map();    // media id -> File
export const bitmaps = new Map();  // media id -> ImageBitmap (gambar)
export const thumbs = new Map();   // media id -> [{t, url}]

export function kindOf(file) {
  const t = file.type || '';
  const n = file.name.toLowerCase();
  if (t.startsWith('image/') || /\.(png|jpe?g|webp|gif|heic|heif|bmp)$/.test(n)) return 'image';
  if (t.startsWith('audio/') || /\.(mp3|m4a|aac|wav|ogg|opus|flac)$/.test(n)) return 'audio';
  if (t.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|3gp)$/.test(n)) return 'video';
  return 'unknown';
}

export async function probe(file) {
  const kind = kindOf(file);
  const m = { id: uid(), name: file.name, size: file.size, lastModified: file.lastModified, type: kind };
  if (kind === 'image') {
    const bmp = await loadBitmap(file);
    m.w = bmp.width; m.h = bmp.height; m.duration = 0; m.hasAudio = false;
    bitmaps.set(m.id, bmp);
    files.set(m.id, file);
    return m;
  }
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const v = kind === 'audio' ? null : await input.getPrimaryVideoTrack();
    const a = await input.getPrimaryAudioTrack();
    if (!v && !a) throw new Error('Fail ini tiada video atau audio yang boleh dibaca.');
    if (v) {
      m.type = 'video';
      m.w = await v.getDisplayWidth(); m.h = await v.getDisplayHeight();
      m.vcodec = await v.getCodec();
      if (!(await v.canDecode())) throw new Error('Telefon ini tidak dapat membaca jenis video ini (' + (m.vcodec || '?') + ').');
      try { const st = await v.computePacketStats(120); m.fps = st.averagePacketRate; } catch { m.fps = 30; }
    } else m.type = 'audio';
    m.hasAudio = !!a && (await a.canDecode().catch(() => false));
    if (a) { m.acodec = await a.getCodec(); m.sampleRate = await a.getSampleRate(); }
    const first = await input.getFirstTimestamp();
    m.first = Math.max(0, first || 0);
    m.duration = (await input.computeDuration()) - m.first;
  } finally { input.dispose?.(); }
  files.set(m.id, file);
  return m;
}

export async function loadBitmap(file) {
  let bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const max = 2048;
  if (Math.max(bmp.width, bmp.height) > max) {
    const s = max / Math.max(bmp.width, bmp.height);
    const b2 = await createImageBitmap(bmp, { resizeWidth: Math.round(bmp.width * s), resizeHeight: Math.round(bmp.height * s), resizeQuality: 'high' });
    bmp.close(); bmp = b2;
  }
  return bmp;
}

// Gambar kecil untuk garis masa (paling banyak 24 sekeping setiap fail).
export async function makeThumbs(m, onUpdate) {
  if (thumbs.has(m.id)) return thumbs.get(m.id);
  const list = [];
  thumbs.set(m.id, list);
  if (m.type === 'image') {
    const c = document.createElement('canvas');
    const bmp = bitmaps.get(m.id); const h = 64, w = Math.round(h * bmp.width / bmp.height);
    c.width = w; c.height = h; c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    list.push({ t: 0, url: c.toDataURL('image/jpeg', 0.7) });
    onUpdate?.(); return list;
  }
  if (m.type !== 'video') return list;
  const input = new Input({ source: new BlobSource(files.get(m.id)), formats: ALL_FORMATS });
  try {
    const v = await input.getPrimaryVideoTrack();
    const sink = new CanvasSink(v, { height: 72 });
    const n = Math.max(2, Math.min(24, Math.ceil(m.duration / 4)));
    const ts = Array.from({ length: n }, (_, i) => m.first + (m.duration * (i + 0.5)) / n);
    let i = 0;
    for await (const wc of sink.canvasesAtTimestamps(ts)) {
      const t = ts[i++] - m.first;
      if (!wc) continue;
      const c = document.createElement('canvas');
      c.width = wc.canvas.width; c.height = wc.canvas.height;
      c.getContext('2d').drawImage(wc.canvas, 0, 0);
      list.push({ t, url: c.toDataURL('image/jpeg', 0.6) });
      if (i % 4 === 0 || i === n) onUpdate?.();
    }
  } catch (e) { console.warn('thumbs', e); }
  finally { input.dispose?.(); }
  onUpdate?.();
  return list;
}

export function thumbAt(id, t) {
  const l = thumbs.get(id);
  if (!l || !l.length) return null;
  let best = l[0];
  for (const x of l) if (Math.abs(x.t - t) < Math.abs(best.t - t)) best = x;
  return best.url;
}

// padankan fail yang dipilih semula dengan media lama (nama + saiz)
export function matchFile(media, file) {
  return media.name === file.name && media.size === file.size;
}
