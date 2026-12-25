// lib/tokens.js — tokens de acceso personales para la API v1 (en la base solo su hash)
import { randomBytes } from 'node:crypto';
import { db, sha256 } from './db.js';
import { fail } from './http.js';

export const SCOPES = ['read', 'write'];
export const MAX_TOKENS = 10;
export const MAX_DAYS = 365;
const PREFIX = 'nbk_';

const toPublic = (t) => ({ ...t, scopes: t.scopes.split(' ') });

/** Crea un token y devuelve su valor, que no se puede volver a ver */
export function createToken(user, { name, scopes, days }) {
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!cleanName || cleanName.length > 60) fail(400, 'bad_token_name', 'Invalid token name');
  if (!Array.isArray(scopes) || !scopes.length || scopes.some((s) => !SCOPES.includes(s))) {
    fail(400, 'bad_scopes', 'Invalid scopes');
  }
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) fail(400, 'bad_expiry', 'Invalid expiry');
  db.prepare("DELETE FROM api_tokens WHERE user_id = ? AND expires_at <= datetime('now')").run(user.id);
  const count = db.prepare('SELECT COUNT(*) AS c FROM api_tokens WHERE user_id = ?').get(user.id).c;
  if (count >= MAX_TOKENS) fail(409, 'too_many_tokens', 'Too many tokens. Revoke one first.');

  const token = PREFIX + randomBytes(32).toString('base64url');
  const info = db
    .prepare(
      `INSERT INTO api_tokens (user_id, name, token_hash, scopes, expires_at)
       VALUES (?, ?, ?, ?, datetime('now', ?))`
    )
    .run(user.id, cleanName, sha256(token), SCOPES.filter((s) => scopes.includes(s)).join(' '), `+${days} days`);
  return { token, info: listTokens(user.id).find((t) => t.id === Number(info.lastInsertRowid)) };
}

export function listTokens(userId) {
  return db
    .prepare(
      `SELECT id, name, scopes, created_at, expires_at, last_used_at,
              (expires_at <= datetime('now')) AS expired
         FROM api_tokens WHERE user_id = ? ORDER BY id DESC`
    )
    .all(userId)
    .map((t) => ({ ...toPublic(t), expired: !!t.expired }));
}

export function revokeToken(userId, id) {
  return db.prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?').run(id, userId).changes;
}

export function revokeAllTokens(userId) {
  return db.prepare('DELETE FROM api_tokens WHERE user_id = ?').run(userId).changes;
}

/** Usuario y permisos de un token vigente, o null */
export function getUserByToken(token) {
  if (!token?.startsWith(PREFIX)) return null;
  const row = db
    .prepare(
      `SELECT t.id AS token_id, t.name, t.scopes, t.expires_at,
              (t.last_used_at IS NULL OR t.last_used_at < datetime('now', '-1 minute')) AS stale,
              u.id, u.username, u.demo_expires_at
         FROM api_tokens t JOIN users u ON u.id = t.user_id
        WHERE t.token_hash = ? AND t.expires_at > datetime('now')
          AND (u.demo_expires_at IS NULL OR u.demo_expires_at > datetime('now'))`
    )
    .get(sha256(token));
  if (!row) return null;
  if (row.stale) db.prepare("UPDATE api_tokens SET last_used_at = datetime('now') WHERE id = ?").run(row.token_id);
  return {
    user: { id: row.id, username: row.username, isDemo: !!row.demo_expires_at },
    token: { name: row.name, scopes: row.scopes.split(' '), expiresAt: row.expires_at },
  };
}
