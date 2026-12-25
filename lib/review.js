// lib/review.js — repaso espaciado (sistema Leitner): cuanto mejor te sabes una tarjeta, más tarda en volver
import { db } from './db.js';

/** Días hasta el próximo repaso según la caja. La caja 0 vuelve en 10 minutos. */
export const BOX_DAYS = [0, 1, 3, 7, 14, 30, 60];
export const GRADES = ['again', 'hard', 'good'];

/** again = vuelve al principio · hard = misma caja · good = sube una caja */
export function nextBox(box, grade) {
  if (grade === 'again') return 0;
  if (grade === 'hard') return Math.max(1, box);
  return Math.min(BOX_DAYS.length - 1, box + 1);
}

export function reviewCard(userId, setId, card, grade) {
  const prev = db.prepare('SELECT box FROM card_reviews WHERE set_id = ? AND card = ?').get(setId, card)?.box ?? 0;
  const box = nextBox(prev, grade);
  const wait = box === 0 ? '+10 minutes' : `+${BOX_DAYS[box]} days`;
  return db
    .prepare(
      `INSERT INTO card_reviews (set_id, card, user_id, box, due_at, reviewed_at)
       VALUES (?, ?, ?, ?, datetime('now', ?), datetime('now'))
       ON CONFLICT(set_id, card) DO UPDATE SET box = excluded.box, due_at = excluded.due_at, reviewed_at = excluded.reviewed_at
       RETURNING card, box, due_at`
    )
    .get(setId, card, userId, box, wait);
}

export const reviewsOf = (setId) => db.prepare('SELECT card, box, due_at FROM card_reviews WHERE set_id = ? ORDER BY card').all(setId);

/** Lo vencido, lo más atrasado primero. Los mazos de apuntes en la papelera no cuentan. */
export function dueCards(userId, limit = 60) {
  const rows = db
    .prepare(
      `SELECT r.set_id, r.card, r.box, s.title, s.data_json
         FROM card_reviews r JOIN study_sets s ON s.id = r.set_id LEFT JOIN notes n ON n.id = s.note_id
        WHERE r.user_id = ? AND r.due_at <= datetime('now') AND n.deleted_at IS NULL
        ORDER BY r.due_at, r.set_id, r.card`
    )
    .all(userId);
  const cache = new Map();
  const cards = [];
  for (const r of rows.slice(0, limit)) {
    if (!cache.has(r.set_id)) cache.set(r.set_id, JSON.parse(r.data_json).cards);
    const c = cache.get(r.set_id)[r.card];
    if (c) cards.push({ setId: r.set_id, card: r.card, box: r.box, title: r.title, q: c.q, a: c.a });
  }
  return { total: rows.length, cards };
}
