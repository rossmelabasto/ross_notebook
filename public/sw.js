// sw.js — Notebook sin conexión. El servidor completa __BUILD__ (huella de los archivos) y __CORE__ (qué guardar),
// así cada versión se instala entera: nunca se mezclan archivos viejos con nuevos.
const CACHE = 'notebook-__BUILD__';
const CORE = __CORE__;
const SHARE = 'notebook-share';       // lo que otra app comparte, hasta que elijas el apunte
const BRAND = 'notebook-brand';       // fuentes y colores de marca (otro dominio)
const BRAND_ORIGIN = 'https://brand.rossmel.com';

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    // ?v= evita que un proxy o CDN entregue un archivo de la versión anterior; se guarda con su dirección normal
    await Promise.all(CORE.map(async (u) => {
      const res = await fetch(`${u}?v=__BUILD__`, { cache: 'reload' });
      if (!res.ok) throw new Error(`${u}: ${res.status}`);
      await c.put(u, res);
    }));
    // versiones anteriores a la 3 no saben pedir el cambio: se reemplazan en el acto
    if ((await caches.keys()).some((k) => /^notebook-v\d+$/.test(k))) await self.skipWaiting();
  })());
});

// la versión nueva espera a que toques "Recargar" (o a que cierres la app)
self.addEventListener('message', (e) => { if (e.data === 'update') self.skipWaiting(); });

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => ![CACHE, SHARE, BRAND].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin === location.origin && url.pathname === '/share' && e.request.method === 'POST') return e.respondWith(receiveShare(e.request));
  if (e.request.method !== 'GET') return;
  if (url.origin === BRAND_ORIGIN) return e.respondWith(brand(e));
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // datos privados: los guarda la app en IndexedDB y los borra al salir
  if (e.request.mode === 'navigate') return e.respondWith(caches.match('/').then((r) => r || fetch(e.request)));
  e.respondWith(caches.open(CACHE).then((c) => c.match(e.request)).then((r) => r || fetch(e.request)));
});

// lo guardado al instante; en segundo plano se busca si cambió
async function brand(e) {
  const c = await caches.open(BRAND);
  const old = await c.match(e.request);
  const fresh = fetch(e.request).then((res) => {
    if (res.ok) c.put(e.request, res.clone());
    return res;
  });
  if (!old) return fresh;
  e.waitUntil(fresh.catch(() => {}));
  return old;
}

async function receiveShare(request) {
  const form = await request.formData();
  const text = ['title', 'text', 'url'].map((k) => String(form.get(k) || '').trim()).filter(Boolean);
  const files = form.getAll('images').filter((f) => f.size);
  const c = await caches.open(SHARE);
  await Promise.all(files.map((f, i) => c.put(`/shared/${i}`, new Response(f, { headers: { 'Content-Type': f.type, 'X-Name': encodeURIComponent(f.name) } }))));
  await c.put('/shared/meta', new Response(JSON.stringify({ text: [...new Set(text)].join('\n'), files: files.length })));
  return Response.redirect('/#/share', 303);
}
