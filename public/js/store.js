// store.js — lo que la app guarda en este dispositivo (IndexedDB): copias para leer sin conexión y envíos pendientes
// Si el navegador no deja usar IndexedDB (modo privado), todo sigue funcionando pero no sobrevive al cierre.

let dbPromise = null;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('notebook', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('cache');
      req.result.createObjectStore('outbox', { keyPath: 'cid' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run(store, mode, fn, fallback) {
  try {
    const db = await open();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } catch {
    return fallback;
  }
}

export const cachePut = (key, data) => run('cache', 'readwrite', (s) => s.put({ data, at: Date.now() }, key));
export const cacheGet = (key) => run('cache', 'readonly', (s) => s.get(key));
export const cacheDelete = (key) => run('cache', 'readwrite', (s) => s.delete(key));

export const jobPut = (job) => run('outbox', 'readwrite', (s) => s.put(job));
export const jobDelete = (cid) => run('outbox', 'readwrite', (s) => s.delete(cid));
export const jobAll = () => run('outbox', 'readonly', (s) => s.getAll(), []);

/** Al cerrar sesión no queda ningún apunte en el dispositivo */
export async function wipeDevice({ keepOutbox = false } = {}) {
  await run('cache', 'readwrite', (s) => s.clear());
  if (!keepOutbox) await run('outbox', 'readwrite', (s) => s.clear());
}
