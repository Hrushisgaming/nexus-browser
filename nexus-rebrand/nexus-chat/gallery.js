// Pictures and videos are too big for chrome.storage, so they live in IndexedDB.
const KEEP = 60;
let opening;
const db = () => (opening ||= new Promise((resolve, reject) => {
  const r = indexedDB.open('nexus-create', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'id' });
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => { opening = null; reject(r.error); };
}));
const run = async (mode, fn) => {
  const tx = (await db()).transaction('items', mode), req = fn(tx.objectStore('items'));
  return new Promise((resolve, reject) => { tx.oncomplete = () => resolve(req?.result); tx.onabort = tx.onerror = () => reject(tx.error); });
};
export const putItem = async (item) => { await run('readwrite', (s) => s.put(item)); return item; };
export const getItem = (id) => run('readonly', (s) => s.get(id));
export const removeItem = (id) => run('readwrite', (s) => s.delete(id));
export const allItems = async () => (await run('readonly', (s) => s.getAll())).sort((a, b) => b.ts - a.ts);
export async function addItem(item) {
  const full = await putItem({ id: crypto.randomUUID(), ts: Date.now(), ...item });
  for (const old of (await allItems()).slice(KEEP).filter((x) => x.status !== 'running')) await removeItem(old.id);
  return full;
}
export const fileName = (item) => {
  const ext = (item.blob?.type.split('/')[1] || (item.kind === 'video' ? 'mp4' : 'png')).replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '');
  const words = String(item.prompt || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  return `nexus-${words || item.kind}.${ext}`;
};
