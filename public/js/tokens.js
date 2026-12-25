// tokens.js — tokens de acceso para otras apps (API v1): crear, copiar una sola vez y revocar
import { el, icon, btn, api, toast, toastError, confirmModal, openModal, field, input, setBtnBusy, copyText, fmtRelative, fmtDate } from './core.js';
import { t } from './i18n.js';

const DAYS = [7, 30, 90, 365];

export async function openTokens() {
  const { modal, close } = openModal({ title: t('tokens.title'), sub: t('tokens.sub'), wide: true });
  const list = el('div', 'session-list');
  modal.appendChild(list);
  const actions = el('div', 'actions');
  actions.append(
    btn('btn', { label: t('common.close'), onClick: () => close() }),
    btn('btn btn-primary', { icon: 'plus', label: t('tokens.new'), onClick: () => newToken(load) })
  );
  modal.appendChild(actions);

  async function load() {
    const { tokens } = await api('/api/tokens');
    list.replaceChildren();
    if (!tokens.length) list.appendChild(el('p', 'sub', t('tokens.none')));
    for (const tk of tokens) {
      const row = el('div', 'session-row');
      const info = el('div', 'session-info');
      info.append(
        el('div', 'nm', `${tk.name} · ${tk.scopes.includes('write') ? t('tokens.readWrite') : t('tokens.read')}`),
        el('div', 'sub', [
          tk.expired ? t('tokens.expired') : `${t('tokens.expires')} ${fmtDate(tk.expires_at, false)}`,
          tk.last_used_at ? `${t('tokens.used')} ${fmtRelative(tk.last_used_at)}` : t('tokens.neverUsed'),
        ].join(' · '))
      );
      row.append(icon('key'), info, btn('btn btn-sm', {
        label: t('tokens.revoke'),
        onClick: async () => {
          const yes = await confirmModal({ title: t('tokens.revokeTitle', { name: tk.name }), message: t('tokens.revokeMsg'), confirmLabel: t('tokens.revoke') });
          if (!yes) return;
          try { await api('/api/tokens/' + tk.id, { method: 'DELETE' }); await load(); } catch (e) { toastError(e); }
        },
      }));
      list.appendChild(row);
    }
  }
  load().catch(toastError);
}

/** Selector de una opción entre varias; devuelve [elemento, () => valor] */
function choice(options, initial) {
  let value = initial;
  const seg = el('div', 'seg');
  const paint = () => [...seg.children].forEach((b, i) => {
    b.classList.toggle('active', options[i].value === value);
    b.setAttribute('aria-pressed', String(options[i].value === value));
  });
  for (const o of options) seg.appendChild(btn('seg-btn', { label: o.label, onClick: () => { value = o.value; paint(); } }));
  paint();
  return [seg, () => value];
}

function newToken(onCreated) {
  const { modal, close } = openModal({ title: t('tokens.new'), sub: t('tokens.newSub') });
  const name = input('text', '', { maxLength: 60, placeholder: 'Claude Code', autocomplete: 'off' });
  const [access, getAccess] = choice(
    [{ value: 'read', label: t('tokens.read') }, { value: 'write', label: t('tokens.readWrite') }], 'read'
  );
  const [expiry, getDays] = choice(DAYS.map((d) => ({ value: d, label: t('tokens.days', { n: d }) })), 30);
  modal.append(
    field(t('common.name'), name),
    el('div', 'mini-label', t('tokens.access')), access,
    el('div', 'mini-label', t('tokens.expiry')), expiry
  );
  const ok = btn('btn btn-primary', { label: t('common.create') });
  const actions = el('div', 'actions');
  actions.append(btn('btn', { label: t('common.cancel'), onClick: () => close() }), ok);
  modal.appendChild(actions);
  ok.onclick = async () => {
    setBtnBusy(ok, true);
    try {
      const scopes = getAccess() === 'write' ? ['read', 'write'] : ['read'];
      const { token } = await api('/api/tokens', { method: 'POST', body: { name: name.value, scopes, days: getDays() } });
      close();
      showToken(token);
      await onCreated();
    } catch (e) { setBtnBusy(ok, false); toastError(e); }
  };
  name.focus();
}

function showToken(token) {
  const { modal, close } = openModal({ title: t('tokens.created'), sub: t('tokens.createdSub') });
  const value = input('text', token, { readOnly: true });
  value.onfocus = () => value.select();
  modal.appendChild(field('Token', value));
  const actions = el('div', 'actions');
  actions.append(
    btn('btn', { label: t('common.close'), onClick: () => close() }),
    btn('btn btn-primary', { icon: 'copy', label: t('common.copy'), onClick: async () => { await copyText(token); toast(t('common.copied'), 'ok'); } })
  );
  modal.appendChild(actions);
}
