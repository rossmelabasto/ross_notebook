// test/v1.test.js — tokens de acceso y API v1: permisos, aislamiento, páginas y límites
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, client } from './helpers.js';

let app;
let ana;
let bob;
let readToken;
let writeToken;
let noteId;

const v1 = async (path, token, { method = 'GET', body } = {}) => {
  const res = await fetch(`${app.base}/api/v1${path}`, {
    method,
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, data: await res.json() };
};
const newToken = async (who, scopes, extra = {}) =>
  (await who.post('/api/tokens', { name: 'test', scopes, days: 30, ...extra })).data.token;

before(async () => {
  app = await startApp();
  ana = client(app.base);
  bob = client(app.base);
  await ana.post('/api/setup', { token: 'setup-token', username: 'ana', password: 'password123' });
  await ana.post('/api/admin/users', { username: 'bob', password: 'bobpassword' });
  await bob.post('/api/login', { username: 'bob', password: 'bobpassword' });
  readToken = await newToken(ana, ['read']);
  writeToken = await newToken(ana, ['read', 'write']);
  const subject = (await ana.post('/api/subjects', { name: 'Biología' })).data.id;
  noteId = (await ana.post('/api/notes', { title: 'Célula', subject_id: subject, content: 'La fotosíntesis ocurre en los cloroplastos.' })).data.id;
  await app.jobs.indexIdle();
});
after(() => app.close());

test('el token solo se ve al crearlo y en la base queda su hash', async () => {
  const r = await ana.post('/api/tokens', { name: 'laptop', scopes: ['read'], days: 7 });
  assert.equal(r.status, 201);
  assert.match(r.data.token, /^nbk_[\w-]{43}$/);
  assert.deepEqual(r.data.info.scopes, ['read']);
  const listed = await ana.get('/api/tokens');
  assert.ok(!JSON.stringify(listed.data).includes(r.data.token));
  assert.ok(!JSON.stringify(app.db.prepare('SELECT * FROM api_tokens').all()).includes(r.data.token));
  assert.equal((await ana.del(`/api/tokens/${r.data.info.id}`)).status, 200);
  assert.equal((await v1('/me', r.data.token)).status, 401, 'revocado al instante');
});

test('datos inválidos al crear un token', async () => {
  const post = async (body) => (await bob.post('/api/tokens', { name: 'x', scopes: ['read'], days: 30, ...body })).data.code;
  assert.equal(await post({ name: ' ' }), 'bad_token_name');
  assert.equal(await post({ scopes: ['admin'] }), 'bad_scopes');
  assert.equal(await post({ scopes: [] }), 'bad_scopes');
  assert.equal(await post({ days: 0 }), 'bad_expiry');
  assert.equal(await post({ days: 366 }), 'bad_expiry');
});

test('sin token, inválido, vencido o con la cookie de sesión → 401', async () => {
  const none = await v1('/me');
  assert.equal(none.status, 401);
  assert.equal(none.headers.get('www-authenticate'), 'Bearer');
  const bad = await v1('/me', 'nbk_nope');
  assert.equal(bad.headers.get('www-authenticate'), 'Bearer error="invalid_token"');
  assert.equal((await ana.get('/api/v1/notes')).status, 401, 'la cookie no sirve en v1');

  const token = await newToken(ana, ['read'], { name: 'old' });
  app.db.prepare("UPDATE api_tokens SET expires_at = datetime('now', '-1 second') WHERE name = 'old'").run();
  assert.equal((await v1('/me', token)).status, 401);
  assert.equal((await ana.get('/api/tokens')).data.tokens.find((t) => t.name === 'old').expired, true);
});

test('un token no sirve en las rutas de la app ni para crear otros tokens', async () => {
  for (const [method, path] of [['GET', '/api/notes'], ['GET', '/api/tokens'], ['GET', '/api/export'], ['POST', '/api/tokens']]) {
    const res = await fetch(app.base + path, { method, headers: { Authorization: `Bearer ${writeToken}`, 'X-NB': '1' } });
    assert.equal(res.status, 401, `${method} ${path}`);
  }
});

test('permisos: leer no deja escribir y escribir no deja leer', async () => {
  const denied = await v1('/notes', readToken, { method: 'POST', body: { title: 'x', text: 'y' } });
  assert.equal(denied.status, 403);
  assert.equal(denied.data.code, 'insufficient_scope');
  assert.match(denied.headers.get('www-authenticate'), /scope="write"/);
  const onlyWrite = await newToken(ana, ['write'], { name: 'w' });
  assert.equal((await v1('/notes', onlyWrite)).status, 403);
  assert.equal((await v1(`/notes/${noteId}`, onlyWrite)).status, 403);
  assert.equal((await v1('/search?q=x', onlyWrite)).status, 403);
  assert.deepEqual((await v1('/me', onlyWrite)).data.token.scopes, ['write']);
});

test('cada quien ve solo lo suyo', async () => {
  const token = await newToken(bob, ['read', 'write']);
  assert.equal((await v1(`/notes/${noteId}`, token)).status, 404);
  assert.deepEqual((await v1('/notes', token)).data.notes, []);
  assert.deepEqual((await v1('/search?q=fotosintesis', token)).data.results, []);
  assert.equal((await v1('/notes', token, { method: 'POST', body: { title: 'x', text: 'y', subject: 'Biología' } })).data.code, 'bad_subject');
  const id = (await ana.get('/api/tokens')).data.tokens[0].id;
  assert.equal((await bob.del(`/api/tokens/${id}`)).status, 404);
});

test('buscar: encuentra por palabra, filtra por materia y descarta lo que no tiene que ver', async () => {
  const hit = await v1('/search?q=fotosintesis', readToken);
  assert.equal(hit.data.results[0].note_id, noteId);
  assert.equal(hit.data.results[0].subject, 'Biología');
  assert.equal(hit.data.results[0].keyword_match, true);
  assert.equal(hit.data.semantic, true);
  assert.deepEqual((await v1('/search?q=mongolia', readToken)).data.results, []);
  assert.equal((await v1('/search?q=x&subject=nada', readToken)).data.code, 'bad_subject');
  assert.equal((await v1('/search', readToken)).data.code, 'bad_query');
  assert.equal((await v1('/search?q=x&limit=21', readToken)).data.code, 'bad_limit');
});

test('agregar un apunte: queda buscable y con el nombre del token como remitente', async () => {
  const r = await v1('/notes', writeToken, { method: 'POST', body: { title: 'Genes', text: 'El ADN guarda la herencia.', subject: 'biología' } });
  assert.equal(r.status, 201);
  const web = (await ana.get(`/api/notes/${r.data.note.id}`)).data.note;
  assert.equal(web.messages[0].sender, 'test');
  await app.jobs.indexIdle();
  const found = (await v1('/search?q=herencia', readToken)).data.results[0];
  assert.equal(found.note_id, r.data.note.id);
  for (const body of [{ title: '', text: 'x' }, { title: 'x' }, { title: 'x', text: 5 }, { title: 'x', text: 'a'.repeat(20_001) }]) {
    assert.equal((await v1('/notes', writeToken, { method: 'POST', body })).status, 400);
  }
});

test('la lista se recorre entera aunque entre un apunte nuevo a mitad', async () => {
  const mine = await newToken(bob, ['read', 'write'], { name: 'pages' });
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push((await bob.post('/api/notes', { title: `n${i}`, content: 'x' })).data.id);
  const seen = [];
  let cursor = '';
  do {
    const { data } = await v1(`/notes?limit=2${cursor && `&cursor=${cursor}`}`, mine);
    seen.push(...data.notes.map((n) => n.id));
    if (!cursor) await bob.post('/api/notes', { title: 'late', content: 'x' });
    cursor = data.next_cursor;
  } while (cursor);
  assert.deepEqual(seen, ids.reverse());
  assert.equal((await v1('/notes?cursor=zzz', mine)).data.code, 'bad_cursor');
});

test('un apunte largo se lee por partes sin perder ni repetir texto', async () => {
  const token = await newToken(bob, ['read'], { name: 'long' });
  const id = (await bob.post('/api/notes', { title: 'largo' })).data.id;
  const texts = ['corto', '🙂'.repeat(150), 'fin'];
  await bob.post(`/api/notes/${id}/messages`, { content: texts });
  const parts = new Map();
  let cursor = '';
  let pages = 0;
  do {
    const { data } = await v1(`/notes/${id}?max_chars=101${cursor && `&cursor=${cursor}`}`, token);
    assert.ok(data.messages.reduce((n, m) => n + m.text.length, 0) <= 101);
    for (const m of data.messages) {
      assert.ok(m.text.isWellFormed(), 'no parte un emoji');
      parts.set(m.id, (parts.get(m.id) || '') + m.text);
    }
    cursor = data.next_cursor;
    pages++;
  } while (cursor);
  assert.deepEqual([...parts.values()], texts);
  assert.ok(pages > 2);
  assert.equal((await v1(`/notes/${id}?cursor=abc`, token)).data.code, 'bad_cursor');
});

test('una demo puede crear tokens; mueren con ella y respetan sus límites', async () => {
  const demo = client(app.base);
  await demo.post('/api/demo', { lang: 'en' });
  const token = await newToken(demo, ['read', 'write']);
  assert.equal((await v1('/notes', token)).data.notes.length, 3);
  assert.equal((await v1('/notes', token, { method: 'POST', body: { title: 'x', text: 'a'.repeat(1501) } })).data.code, 'demo_limit');
  app.db.exec("UPDATE users SET demo_expires_at = datetime('now', '-1 second') WHERE demo_expires_at IS NOT NULL");
  assert.equal((await v1('/notes', token)).status, 401);
});

test('límite de escrituras con Retry-After', async () => {
  let last;
  for (let i = 0; i < 21; i++) last = await v1('/notes', writeToken, { method: 'POST', body: {} });
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers.get('retry-after')) > 0);
  assert.equal((await v1('/notes', readToken)).status, 200, 'leer sigue disponible');
});

test('cambiar la contraseña revoca los tokens', async () => {
  const token = await newToken(bob, ['read'], { name: 'pw' });
  assert.equal((await v1('/me', token)).status, 200);
  const r = await bob.put('/api/me/password', { current: 'bobpassword', password: 'newpassword1' });
  assert.ok(r.data.revokedTokens >= 1);
  assert.equal((await v1('/me', token)).status, 401);
});
