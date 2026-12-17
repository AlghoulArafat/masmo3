// IndexedDB layer — كل البيانات محلية على الجهاز، لا يُرفع أي شيء لأي سيرفر.
const DB_NAME = 'masmo3';
const DB_VER = 1;
let _db = null;

export function openDB() {
  if (_db) return Promise.resolve(_db);
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('docs')) {
        const s = db.createObjectStore('docs', { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt');
        s.createIndex('lastOpenedAt', 'lastOpenedAt');
        s.createIndex('status', 'status');
        s.createIndex('type', 'type');
      }
      if (!db.objectStoreNames.contains('blocks')) {
        const b = db.createObjectStore('blocks', { keyPath: ['docId', 'idx'] });
        b.createIndex('docId', 'docId');
      }
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'k' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
    };
    r.onsuccess = () => { _db = r.result; res(_db); };
    r.onerror = () => rej(r.error);
  });
}

function tx(store, mode = 'readonly') {
  return openDB().then(db => db.transaction(store, mode).objectStore(store));
}
function wrap(req) {
  return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
}

export const db = {
  async put(store, val) { return wrap((await tx(store, 'readwrite')).put(val)); },
  async get(store, key) { return wrap((await tx(store)).get(key)); },
  async del(store, key) { return wrap((await tx(store, 'readwrite')).delete(key)); },
  async all(store) { return wrap((await tx(store)).getAll()); },

  async putMany(store, arr) {
    const s = await tx(store, 'readwrite');
    return new Promise((res, rej) => {
      const t = s.transaction;
      t.oncomplete = () => res(true);
      t.onerror = () => rej(t.error);
      for (const v of arr) s.put(v);
    });
  },

  async blocksOf(docId) {
    const s = await tx('blocks');
    return wrap(s.index('docId').getAll(IDBKeyRange.only(docId)));
  },

  async deleteDoc(docId) {
    const o = await tx('blocks', 'readwrite');
    const keys = await wrap(o.index('docId').getAllKeys(IDBKeyRange.only(docId)));
    for (const k of keys) o.delete(k);
    await db.del('docs', docId);
  },

  // settings helpers
  async settings() {
    const rows = await db.all('settings');
    const o = {};
    for (const r of rows) o[r.k] = r.v;
    return o;
  },
  async setSetting(k, v) { return db.put('settings', { k, v }); },
};

export function uid(prefix = 'd') {
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}
