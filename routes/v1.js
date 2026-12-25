// routes/v1.js — API pública versionada: Authorization: Bearer, nunca cookies (por eso no necesita CSRF)
import express, { Router } from 'express';
import { db, tx } from '../lib/db.js';
import { config } from '../lib/config.js';
import { clientIp, fail, hit, HttpError, intParam, limiter } from '../lib/http.js';
import { getUserByToken } from '../lib/tokens.js';
import { checkDemo } from '../lib/demo.js';
import { embed } from '../lib/llm.js';
import { scheduleIndex } from '../lib/jobs.js';
import { hybridSearch } from '../lib/rag/search.js';
import { messageBody } from '../lib/rag/chunker.js';
import { MESSAGE_SELECT, ownNote } from './notes.js';

export const router = Router();

const MAX_TEXT = 20_000;
const PAGE_MESSAGES = 200;
const EMBED_WAIT_MS = 4000;

const iso = (s) => `${s.replace(' ', 'T')}Z`;

/* ---------- autenticación ---------- */

router.use((req, res, next) => {
  const bearer = /^Bearer ([\w-]+)$/i.exec(req.headers.authorization || '')?.[1];
  const auth = getUserByToken(bearer);
  if (!auth) {
    if (!hit(`v1-bad:${clientIp(req)}`, 30, 60_000)) fail(429, 'rate_limited', 'Too many requests, please slow down.');
    res.setHeader('WWW-Authenticate', bearer ? 'Bearer error="invalid_token"' : 'Bearer');
    fail(401, 'invalid_token', 'Missing, invalid or expired token');
  }
  req.user = auth.user;
  req.token = auth.token;
  next();
});

// El cuerpo se lee después de autenticar
router.use(express.json({ limit: '256kb' }));

const requireScope = (scope) => (req, res, next) => {
  if (!req.token.scopes.includes(scope)) {
    res.setHeader('WWW-Authenticate', `Bearer error="insufficient_scope", scope="${scope}"`);
    return next(new HttpError(403, 'insufficient_scope', `This token does not have the ${scope} scope`));
  }
  next();
};
const read = [requireScope('read'), limiter('v1-read', 120, 60_000)];
const search = [requireScope('read'), limiter('v1-search', 30, 60_000)];
const write = [requireScope('write'), limiter('v1-write', 20, 60_000)];

/* ---------- parámetros ---------- */

function intQuery(raw, { def, min, max, name }) {
  if (raw === undefined) return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) fail(400, `bad_${name}`, `${name} must be between ${min} and ${max}`);
  return n;
}

/** Materia por nombre → id (undefined = sin filtro) */
function subjectId(userId, raw) {
  if (raw === undefined || raw === null) return undefined;
  const row = typeof raw === 'string' && db.prepare('SELECT id FROM subjects WHERE user_id = ? AND name = ?').get(userId, raw.trim());
  if (!row) fail(400, 'bad_subject', 'There is no subject with that name');
  return row.id;
}

const badCursor = () => fail(400, 'bad_cursor', 'Invalid cursor');

/* ---------- lectura ---------- */

router.get('/me', limiter('v1-read', 120, 60_000), (req, res) => {
  res.json({ username: req.user.username, token: { name: req.token.name, scopes: req.token.scopes, expires_at: iso(req.token.expiresAt) } });
});

router.get('/subjects', read, (req, res) => {
  const subjects = db
    .prepare(
      `SELECT s.name, COUNT(n.id) AS note_count
         FROM subjects s LEFT JOIN notes n ON n.subject_id = s.id AND n.deleted_at IS NULL
        WHERE s.user_id = ? GROUP BY s.id ORDER BY s.name COLLATE NOCASE`
    )
    .all(req.user.id);
  res.json({ subjects });
});

// Apuntes por última modificación. El cursor es la posición del último (fecha, id): no se corre si entran otros
router.get('/notes', read, (req, res) => {
  const limit = intQuery(req.query.limit, { def: 20, min: 1, max: 100, name: 'limit' });
  const subject = subjectId(req.user.id, req.query.subject);
  let sql = `
    SELECT n.id, n.title, s.name AS subject, n.created_at, n.updated_at,
           (SELECT COUNT(*) FROM messages WHERE note_id = n.id) AS message_count
      FROM notes n LEFT JOIN subjects s ON s.id = n.subject_id
     WHERE n.user_id = ? AND n.deleted_at IS NULL`;
  const params = [req.user.id];
  if (subject !== undefined) {
    sql += ' AND n.subject_id = ?';
    params.push(subject);
  }
  if (req.query.cursor !== undefined) {
    const m = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\|(\d{1,15})$/.exec(Buffer.from(String(req.query.cursor), 'base64url').toString());
    if (!m) badCursor();
    sql += ' AND (n.updated_at, n.id) < (?, ?)';
    params.push(m[1], Number(m[2]));
  }
  sql += ' ORDER BY n.updated_at DESC, n.id DESC LIMIT ?';
  const rows = db.prepare(sql).all(...params, limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  res.json({
    notes: page.map((n) => ({ ...n, created_at: iso(n.created_at), updated_at: iso(n.updated_at) })),
    next_cursor: rows.length > limit ? Buffer.from(`${last.updated_at}|${last.id}`).toString('base64url') : null,
  });
});

/** Corta sin partir un par sustituto (emoji) */
function sliceText(text, from, max) {
  let end = Math.min(from + max, text.length);
  if (end < text.length && end - from > 1 && /[\uD800-\uDBFF]/.test(text[end - 1])) end -= 1;
  return { text: text.slice(from, end), end };
}

// Un apunte por partes de hasta max_chars. Cursor: <id de mensaje>.<posición dentro de su texto>
router.get('/notes/:id', read, (req, res) => {
  const note = ownNote(req.user.id, req.params.id);
  const maxChars = intQuery(req.query.max_chars, { def: 8000, min: 100, max: 50_000, name: 'max_chars' });
  let fromId = 0;
  let offset = 0;
  if (req.query.cursor !== undefined) {
    const m = /^(\d{1,15})\.(\d{1,9})$/.exec(String(req.query.cursor));
    if (!m) badCursor();
    [fromId, offset] = [Number(m[1]), Number(m[2])];
  }
  const rows = db
    .prepare(`${MESSAGE_SELECT} WHERE m.note_id = ? AND m.id >= ? ORDER BY m.id LIMIT ?`)
    .all(note.id, fromId, PAGE_MESSAGES + 1);

  const messages = [];
  let left = maxChars;
  let next = null;
  for (const [i, m] of rows.entries()) {
    if (i === PAGE_MESSAGES || left <= 0) {
      next = `${m.id}.0`;
      break;
    }
    const body = messageBody(m) || '';
    const start = m.id === fromId ? Math.min(offset, body.length) : 0;
    const { text, end } = sliceText(body, start, left);
    left -= text.length;
    messages.push({
      id: m.id, kind: m.kind, sender: m.sender, starred: !!m.starred, created_at: iso(m.created_at),
      text, partial: start > 0 || end < body.length,
    });
    if (end < body.length) {
      next = `${m.id}.${end}`;
      break;
    }
  }
  const subject = note.subject_id ? db.prepare('SELECT name FROM subjects WHERE id = ?').get(note.subject_id)?.name ?? null : null;
  res.json({
    note: { id: note.id, title: note.title, subject, created_at: iso(note.created_at), updated_at: iso(note.updated_at) },
    messages,
    next_cursor: next,
  });
});

/** Vector de la consulta, o null si tarda (cuota gratis agotada) o es una demo: entonces busca solo por palabras */
async function queryVector(user, q) {
  if (user.isDemo && config.embedProvider !== 'fake') return null;
  let timer;
  try {
    const timeout = new Promise((resolve) => { timer = setTimeout(resolve, EMBED_WAIT_MS, [null]); });
    const [vector] = await Promise.race([embed([q]), timeout]);
    return vector;
  } catch (err) {
    console.warn('[v1] búsqueda sin vector:', err.status || '', err.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

router.get('/search', search, async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q || q.length > 500) fail(400, 'bad_query', 'q must have between 1 and 500 characters');
  const limit = intQuery(req.query.limit, { def: 6, min: 1, max: 20, name: 'limit' });
  const subject = subjectId(req.user.id, req.query.subject);
  const vector = await queryVector(req.user, q);
  const { results } = await hybridSearch(req.user.id, q, { scope: { subject }, k: limit, vector, keywordsOnly: !vector });
  res.json({
    results: results
      // los vecinos más cercanos existen siempre, aunque no tengan nada que ver
      .filter((r) => r.keyword || (r.sim ?? 0) >= config.minSim)
      .map((r) => ({
        note_id: r.noteId, title: r.title, subject: r.subjectName, updated_at: iso(r.updatedAt),
        first_message_id: r.firstMsgId, last_message_id: r.lastMsgId,
        text: r.content, similarity: r.sim === null ? null : Number(r.sim.toFixed(3)), keyword_match: r.keyword,
      })),
    semantic: !!vector,
  });
});

/* ---------- escritura ---------- */

// El remitente es el nombre del token: en el hilo se ve qué texto no escribió la persona
router.post('/notes', write, (req, res) => {
  const { title, text, subject } = req.body || {};
  const cleanTitle = typeof title === 'string' ? title.trim() : '';
  if (!cleanTitle || cleanTitle.length > 200) fail(400, 'bad_title', 'title must have between 1 and 200 characters');
  const cleanText = typeof text === 'string' ? text.trim() : '';
  if (!cleanText || cleanText.length > MAX_TEXT) fail(400, 'bad_text', `text must have between 1 and ${MAX_TEXT} characters`);
  const sid = subjectId(req.user.id, subject) ?? null;
  checkDemo(req.user, 'notes');
  checkDemo(req.user, 'messages', 1);
  checkDemo(req.user, 'messageChars', cleanText.length);
  const id = tx(() => {
    const noteId = Number(
      db.prepare('INSERT INTO notes (user_id, subject_id, title) VALUES (?, ?, ?)').run(req.user.id, sid, cleanTitle).lastInsertRowid
    );
    db.prepare("INSERT INTO messages (note_id, user_id, kind, content, sender) VALUES (?, ?, 'text', ?, ?)")
      .run(noteId, req.user.id, cleanText, req.token.name);
    return noteId;
  });
  scheduleIndex(id);
  const note = ownNote(req.user.id, intParam(id));
  res.status(201).json({ note: { id, title: note.title, subject: subject?.trim() ?? null, created_at: iso(note.created_at), updated_at: iso(note.updated_at) } });
});

router.use((req, res, next) => next(new HttpError(404, 'not_found', 'Not found')));
