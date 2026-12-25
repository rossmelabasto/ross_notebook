// test/organize.test.js — papelera, apuntes fijados, envíos repetidos y repaso espaciado
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, client } from './helpers.js';

let app;
let ana;
let eve;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

before(async () => {
  app = await startApp();
  ana = client(app.base);
  eve = client(app.base);
  await ana.post('/api/setup', { token: 'setup-token', username: 'ana', password: 'password123' });
  await ana.post('/api/admin/users', { username: 'eve', password: 'password123' });
  await eve.post('/api/login', { username: 'eve', password: 'password123' });
});
after(() => app.close());

const newNote = async (title, content, subject_id = null) => (await ana.post('/api/notes', { title, content, subject_id })).data.id;
const list = async (q = 'all') => (await ana.get(`/api/notes?subject_id=${q}`)).data.notes;

test('papelera: el apunte desaparece de listas, búsqueda y preguntas, y vuelve entero', async () => {
  const id = await newNote('Volcanes', 'El magma asciende por la chimenea');
  await app.jobs.indexIdle();
  await ana.del(`/api/notes/${id}`);
  assert.equal((await ana.get(`/api/notes/${id}`)).status, 404);
  assert.equal((await list()).some((n) => n.id === id), false);
  assert.equal((await ana.get('/api/search?q=magma')).data.results.length, 0);
  assert.equal(app.db.prepare('SELECT COUNT(*) c FROM chunks WHERE note_id = ?').get(id).c, 0);
  assert.equal((await ana.post(`/api/notes/${id}/messages`, { content: 'x' })).status, 404);

  const trash = (await ana.get('/api/trash')).data;
  assert.equal(trash.notes[0].title, 'Volcanes');
  assert.equal((await eve.post(`/api/trash/${id}/restore`)).status, 404, 'eve no puede tocar lo de ana');
  assert.equal((await eve.del(`/api/trash/${id}`)).status, 404);

  assert.equal((await ana.post(`/api/trash/${id}/restore`)).status, 200);
  await app.jobs.indexIdle();
  assert.equal((await ana.get('/api/search?q=magma')).data.results.length, 1);
  assert.ok(app.db.prepare('SELECT COUNT(*) c FROM chunks WHERE note_id = ?').get(id).c > 0, 'se vuelve a indexar');
});

test('papelera: solo se purga lo que está adentro, y lo vencido se borra solo', async () => {
  const live = await newNote('Vivo', 'sigue aquí');
  assert.equal((await ana.del(`/api/trash/${live}`)).status, 404, 'un apunte vivo no se puede purgar');
  const old = await newNote('Viejo', 'a');
  const recent = await newNote('Reciente', 'b');
  await ana.del(`/api/notes/${old}`);
  await ana.del(`/api/notes/${recent}`);
  app.db.prepare("UPDATE notes SET deleted_at = datetime('now', '-31 days') WHERE id = ?").run(old);
  const { cleanupTrash } = await import('../lib/trash.js');
  assert.equal(cleanupTrash(), 1);
  assert.deepEqual((await ana.get('/api/trash')).data.notes.map((n) => n.title), ['Reciente']);
  assert.equal((await ana.del('/api/trash')).data.deleted, 1);
});

test('borrar una materia con sus apuntes los manda a la papelera; al volver quedan sin carpeta', async () => {
  const subj = (await ana.post('/api/subjects', { name: 'Geología' })).data.id;
  const id = await newNote('Rocas', 'ígneas', subj);
  await ana.del(`/api/subjects/${subj}`, { deleteNotes: true });
  assert.equal((await ana.get('/api/subjects')).data.orphanedCount, 0, 'la papelera no cuenta');
  await ana.post(`/api/trash/${id}/restore`);
  assert.deepEqual((await list('orphaned')).map((n) => n.title), ['Rocas']);
});

test('fijar pone el apunte primero sin cambiar su fecha', async () => {
  const id = await newNote('Fijado', 'a');
  const before = (await list()).find((n) => n.id === id).updated_at;
  await newNote('Más nuevo', 'b');
  assert.equal((await ana.put(`/api/notes/${id}`, { pinned: true })).status, 200);
  const first = (await list())[0];
  assert.deepEqual([first.id, first.pinned, first.updated_at], [id, 1, before]);
});

test('un envío repetido no duplica: textos, tandas y fotos', async () => {
  const id = await newNote('Reenvíos', '');
  const count = () => app.db.prepare('SELECT COUNT(*) c FROM messages WHERE note_id = ?').get(id).c;
  const send = (content, client_ids) => ana.post(`/api/notes/${id}/messages`, { content, client_ids });
  const a = await send(['uno', 'dos'], ['cid-aaaa-1', 'cid-aaaa-2']);
  const b = await send(['uno', 'dos'], ['cid-aaaa-1', 'cid-aaaa-2']);
  assert.deepEqual(a.data.messages.map((m) => m.id), b.data.messages.map((m) => m.id));
  assert.equal(count(), 2);
  // sin identificador (clientes viejos) dos textos iguales son dos mensajes
  await send('igual');
  await send('igual');
  assert.equal(count(), 4);

  const photo = () => {
    const fd = new FormData();
    fd.append('client_id', 'foto-0001');
    fd.append('images', new Blob([PNG], { type: 'image/png' }), 'a.png');
    fd.append('images', new Blob([PNG], { type: 'image/png' }), 'b.png');
    return ana.post(`/api/notes/${id}/images`, fd);
  };
  const p1 = await photo();
  const p2 = await photo();
  assert.equal(p1.data.messages.length, 2);
  assert.deepEqual(p1.data.messages.map((m) => m.id), p2.data.messages.map((m) => m.id));
  assert.equal(count(), 6);
  await app.jobs.indexIdle();
});

test('repaso espaciado: cajas, vencimientos y permisos', async () => {
  const { nextBox, BOX_DAYS } = await import('../lib/review.js');
  assert.deepEqual([nextBox(0, 'good'), nextBox(3, 'hard'), nextBox(5, 'again'), nextBox(0, 'hard')], [1, 3, 0, 1]);
  assert.equal(nextBox(BOX_DAYS.length - 1, 'good'), BOX_DAYS.length - 1);

  const id = await newNote('Células', 'La mitocondria produce energía');
  await app.jobs.indexIdle();
  const set = (await ana.post('/api/study', { kind: 'flashcards', note_id: id })).data.set.id;
  const review = (card, grade, who = ana) => who.post(`/api/study/${set}/review`, { card, grade });
  assert.equal((await review(0, 'good')).data.review.box, 1);
  assert.equal((await review(0, 'nope')).status, 400);
  assert.equal((await review(99, 'good')).status, 400);
  assert.equal((await review(0, 'good', eve)).status, 404);
  assert.equal((await ana.get(`/api/study/${set}`)).data.set.reviews.length, 1);

  assert.equal((await ana.get('/api/study/due')).data.total, 0);
  app.db.prepare("UPDATE card_reviews SET due_at = datetime('now', '-1 hour')").run();
  const due = (await ana.get('/api/study/due')).data;
  assert.equal(due.total, 1);
  assert.ok(due.cards[0].q && due.cards[0].a);
  assert.equal((await eve.get('/api/study/due')).data.total, 0);
  await ana.del(`/api/notes/${id}`);
  assert.equal((await ana.get('/api/study/due')).data.total, 0, 'lo de la papelera no se repasa');
});

test('el service worker sale completo: versión por contenido y todos los archivos existen', async () => {
  const res = await fetch(app.base + '/sw.js');
  const src = await res.text();
  assert.match(src, /'notebook-[0-9a-f]{12}'/);
  assert.equal(res.headers.get('cache-control'), 'no-cache');
  const core = JSON.parse(/const CORE = (\[.*?\]);/.exec(src)[1]);
  assert.ok(core.includes('/js/outbox.js') && core.length > 20);
  for (const u of core) assert.equal((await fetch(app.base + u)).status, 200, u);
});
