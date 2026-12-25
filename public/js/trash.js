// trash.js — papelera: recuperar o borrar para siempre
import { btn, api, confirmModal, el, fmtRelative, icon, openModal, toast, toastError } from './core.js';
import { t } from './i18n.js';
import { refreshAll } from './shell.js';

export async function restoreNote(id) {
  try {
    await api(`/api/trash/${id}/restore`, { method: 'POST' });
    await refreshAll();
    toast(t('trash.restored'), 'ok');
  } catch (e) { toastError(e); }
}

export async function openTrash() {
  let data;
  try { data = await api('/api/trash'); } catch (e) { return toastError(e); }
  const { modal, close } = openModal({ title: t('trash.title'), sub: t('trash.sub', { n: data.days }), wide: true });
  const list = el('div', 'session-list');
  const empty = btn('btn btn-danger', { icon: 'trash', label: t('trash.empty') });
  const paint = () => {
    empty.hidden = !data.notes.length;
    list.replaceChildren(...(data.notes.length ? data.notes.map(row) : [el('div', 'empty-hint small', t('trash.none'))]));
  };
  const remove = (id) => { data.notes = data.notes.filter((n) => n.id !== id); paint(); };
  const row = (n) => {
    const r = el('div', 'session-row');
    const info = el('div', 'session-info');
    info.append(el('div', 'nm', n.title), el('div', 'sub', [n.subject, `${n.message_count} ${t('note.msgs')}`, fmtRelative(n.deleted_at)].filter(Boolean).join(' · ')));
    r.append(icon('fileText'), info,
      btn('btn btn-sm', { icon: 'undo', label: t('trash.restore'), onClick: async () => { await restoreNote(n.id); remove(n.id); } }),
      btn('btn-icon', {
        icon: 'trash', title: t('trash.forever'),
        onClick: async () => {
          if (!(await confirmModal({ title: t('trash.forever'), message: t('trash.foreverMsg', { title: n.title }) }))) return;
          try { await api('/api/trash/' + n.id, { method: 'DELETE' }); remove(n.id); await refreshAll(); } catch (e) { toastError(e); }
        },
      }));
    return r;
  };
  empty.onclick = async () => {
    if (!(await confirmModal({ title: t('trash.empty'), message: t('trash.emptyMsg', { n: data.notes.length }), confirmLabel: t('common.deleteAll') }))) return;
    try { await api('/api/trash', { method: 'DELETE' }); data.notes = []; paint(); await refreshAll(); } catch (e) { toastError(e); }
  };
  const actions = el('div', 'actions');
  actions.append(empty, btn('btn', { label: t('common.close'), onClick: () => close() }));
  modal.append(list, actions);
  paint();
}
