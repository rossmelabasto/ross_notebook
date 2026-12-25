// share.js — lo que otra app comparte con Notebook (texto o fotos): se elige el apunte y entra por la bandeja de salida
import { state, api, btn, el, fmtRelative, openModal, subjectDot, toastError } from './core.js';
import { t } from './i18n.js';
import { openNote } from './editor.js';
import { enqueue } from './outbox.js';
import { refreshAll } from './shell.js';

const CACHE = 'notebook-share';

async function takeShared() {
  if (!('caches' in window)) return null;
  const c = await caches.open(CACHE);
  const meta = await (await c.match('/shared/meta'))?.json();
  if (!meta) return null;
  const files = [];
  for (let i = 0; i < meta.files; i++) {
    const r = await c.match(`/shared/${i}`);
    if (r) files.push(new File([await r.blob()], decodeURIComponent(r.headers.get('X-Name') || 'image'), { type: r.headers.get('Content-Type') }));
  }
  return { text: meta.text, files };
}

export async function openShare() {
  const shared = await takeShared().catch(() => null);
  if (!shared || (!shared.text && !shared.files.length)) return;
  const { modal, close } = openModal({ title: t('share.title'), sub: t('share.sub'), onClose: () => caches.delete(CACHE) });
  if (shared.text) modal.appendChild(el('div', 'share-preview', shared.text.slice(0, 400)));
  if (shared.files.length) modal.appendChild(el('div', 'share-preview', t('share.photos', { n: shared.files.length })));
  const put = async (id) => {
    if (shared.text) enqueue(id, { texts: [shared.text] });
    if (shared.files.length) enqueue(id, { kind: 'images', files: shared.files.slice(0, 10) });
    close();
    await openNote(id);
  };
  const list = el('div', 'actions-col share-list');
  list.appendChild(btn('btn btn-primary', {
    icon: 'plus', label: t('note.new'),
    onClick: async () => {
      try {
        const title = shared.text.split('\n')[0].slice(0, 60) || t('note.untitled');
        const r = await api('/api/notes', { method: 'POST', body: { title, subject_id: null } });
        await refreshAll();
        await put(r.id);
      } catch (e) { toastError(e); }
    },
  }));
  const notes = (await api('/api/notes?subject_id=all').catch(() => ({ notes: state.notes }))).notes;
  for (const n of notes.slice(0, 8)) {
    const b = btn('btn', { onClick: () => put(n.id) });
    b.append(subjectDot(n.subject_id), el('span', 'nm', n.title), el('span', 'hint', fmtRelative(n.updated_at)));
    list.appendChild(b);
  }
  modal.appendChild(list);
}
