// lib/trash.js — papelera: un apunte borrado se puede recuperar durante TRASH_DAYS días
import { db, tx } from './db.js';
import { noteFiles, unlinkQuiet } from './media.js';
import { scheduleIndex } from './jobs.js';

export const TRASH_DAYS = 30;

/** Manda apuntes a la papelera. Sus fragmentos se borran: la IA y la búsqueda dejan de verlos al instante. */
export function trashNotes(ids) {
  const mark = db.prepare("UPDATE notes SET deleted_at = datetime('now'), pinned = 0 WHERE id = ? AND deleted_at IS NULL");
  const dropChunks = db.prepare('DELETE FROM chunks WHERE note_id = ?');
  for (const id of ids) {
    mark.run(id);
    dropChunks.run(id);
  }
}

export function restoreNote(id) {
  // si su materia ya no existe, vuelve a "Sin carpeta" (orphaned se marcó al borrar la materia)
  db.prepare('UPDATE notes SET deleted_at = NULL WHERE id = ?').run(id);
  scheduleIndex(id);
}

/** Borra para siempre, con sus archivos */
export function purgeNotes(ids) {
  const files = ids.flatMap(noteFiles);
  tx(() => {
    const del = db.prepare('DELETE FROM notes WHERE id = ? AND deleted_at IS NOT NULL');
    for (const id of ids) del.run(id);
  });
  files.forEach(unlinkQuiet);
}

export function cleanupTrash() {
  const old = db
    .prepare("SELECT id FROM notes WHERE deleted_at IS NOT NULL AND deleted_at <= datetime('now', ?)")
    .all(`-${TRASH_DAYS} days`)
    .map((r) => r.id);
  if (old.length) {
    purgeNotes(old);
    console.log(`[trash] ${old.length} apuntes vencidos borrados`);
  }
  return old.length;
}
