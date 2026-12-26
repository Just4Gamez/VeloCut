// Simpan fail video, gambar dan muzik projek dalam app (IndexedDB), supaya bila projek dibuka
// semula, fail tidak perlu dipilih lagi. Semuanya kekal dalam telefon, tiada apa dimuat naik.
const DB = 'velocut-media', ST = 'files';
let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST);
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbp = null; rej(r.error); };
  });
  return dbp;
}
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(ST, mode); let out;
    Promise.resolve(fn(t.objectStore(ST))).then(v => { out = v; });
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('abort'));
  });
}

export const storeOk = typeof indexedDB !== 'undefined';

// Minta telefon jangan buang simpanan app ini bila ruang hampir penuh
export async function askPersist() { try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { } }

export async function loadMedia(id) {
  if (!storeOk) return null;
  try {
    const v = await tx('readonly', s => req(s.get(id)));
    if (!v || !v.blob) return null;
    const b = v.blob;
    return b instanceof File ? b : new File([b], v.name || id, { type: b.type, lastModified: v.lastModified || 0 });
  } catch (e) { console.warn('baca simpanan', e); return null; }
}
export async function hasMedia(id) {
  try { return (await tx('readonly', s => req(s.count(id)))) > 0; } catch { return false; }
}
// Pulangkan true jika disimpan, 'space' jika ruang tidak cukup, false jika gagal
export async function saveMedia(id, file) {
  if (!storeOk) return false;
  if (await hasMedia(id)) return true;
  try {
    const est = await navigator.storage?.estimate?.();
    if (est && est.quota && est.quota - est.usage < file.size + 80e6) return 'space';
  } catch { }
  try {
    await tx('readwrite', s => req(s.put({ blob: file, name: file.name, size: file.size, lastModified: file.lastModified, saved: Date.now() }, id)));
    return true;
  } catch (e) {
    console.warn('simpan fail', e);
    return e && /quota/i.test(e.name + ' ' + e.message) ? 'space' : false;
  }
}
export async function storedIds() {
  try { return await tx('readonly', s => req(s.getAllKeys())); } catch { return []; }
}
export async function dropMedia(ids) {
  if (!ids.length) return;
  try { await tx('readwrite', s => { for (const id of ids) s.delete(id); }); } catch (e) { console.warn('padam simpanan', e); }
}
export async function storedBytes() {
  let n = 0;
  try { await tx('readonly', s => new Promise(res => { const c = s.openCursor(); c.onsuccess = () => { const cur = c.result; if (!cur) return res(); n += cur.value?.size || 0; cur.continue(); }; c.onerror = () => res(); })); } catch { }
  return n;
}
