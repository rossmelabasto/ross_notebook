// nav.js — direcciones dentro de la app (#/n/12, #/ask, #/study) y el botón Atrás del celular

const VIEWS = { notes: '#/notes', chat: '#/ask', study: '#/study' };

export const viewHash = (view) => VIEWS[view];
export const noteHash = (id) => `#/n/${id}`;

export function parseRoute(hash = location.hash) {
  const note = /^#\/n\/(\d+)$/.exec(hash);
  if (note) return { view: 'notes', noteId: Number(note[1]) };
  if (hash === '#/new' || hash === '#/share') return { view: 'notes', action: hash.slice(2) };
  const view = Object.keys(VIEWS).find((v) => VIEWS[v] === hash);
  return view ? { view } : null;
}

/** Cambia la dirección sin recargar. `fromList` recuerda que Atrás vuelve a la lista de apuntes. */
export function setRoute(hash, { replace = false, fromList = false } = {}) {
  if (location.hash === hash) return;
  history[replace ? 'replaceState' : 'pushState']({ fromList }, '', hash);
}

export const cameFromList = () => !!history.state?.fromList;

/**
 * Atrás (gesto o botón de Android) cierra lo que está encima —menú, ventana, buscador— en vez de salir de la app.
 * Usa CloseWatcher; donde no existe, Atrás simplemente navega. Devuelve la función que lo suelta.
 */
export function onBack(close) {
  if (!('CloseWatcher' in window)) return () => {};
  let watcher = new CloseWatcher();
  watcher.onclose = () => { watcher = null; close(); };
  return () => {
    const w = watcher;
    watcher = null;
    w?.destroy();
  };
}
