// markdown.js — Markdown seguro (marked + DOMPurify) con insignias de citas [n] clicables
import { marked, Marked } from '/vendor/marked.esm.js';
import DOMPurify from '/vendor/purify.es.mjs';

marked.setOptions({ gfm: true, breaks: true });

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Lo que escribes tú: el HTML se muestra tal cual (en un apunte de programación <div> es contenido) y las
// casillas dejan una marca que después se vuelve un botón
const TASK_OFF = '\uE000';
const TASK_ON = '\uE001';
const noteMarked = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html: ({ text }) => escapeHtml(text),
    checkbox: ({ checked }) => (checked ? TASK_ON : TASK_OFF),
    image: ({ href, text }) => escapeHtml(text || href),
  },
});

/** ¿Tiene formato? Si no, el mensaje se muestra como texto simple: "2 * 3 * 4" no debe volverse cursiva */
export const hasMarkdown = (s) =>
  /```|`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\]\(https?:|^\s{0,3}(#{1,4} \S|[-*+] \S|\d+[.)] \S|> |\|.+\|)/m.test(s);

/** Mensaje de un apunte. onToggle(n) recibe el número de casilla tocada. */
export function renderNoteMarkdown(text, { onToggle } = {}) {
  const frag = toFragment(noteMarked.parse(text));
  const walker = document.createTreeWalker(frag, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) if (/[\uE000\uE001]/.test(walker.currentNode.nodeValue)) nodes.push(walker.currentNode);
  nodes.forEach((node, n) => {
    const on = node.nodeValue.includes(TASK_ON);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'task' + (on ? ' on' : '');
    b.setAttribute('role', 'checkbox');
    b.setAttribute('aria-checked', String(on));
    b.onclick = (e) => { e.stopPropagation(); onToggle?.(n); };
    node.parentElement?.closest('li')?.classList.add('task-item', ...(on ? ['done'] : []));
    node.nodeValue = node.nodeValue.replace(/[\uE000\uE001]\s?/, '');
    node.before(b);
  });
  return frag;
}

/** Marca o desmarca la casilla n dentro del texto (sin contar las que están en bloques de código) */
export function toggleTask(text, n) {
  let fence = false;
  let i = -1;
  return text.split('\n').map((line) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = !fence && /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\].*)$/.exec(line);
    if (!m || ++i !== n) return line;
    return m[1] + (m[2] === ' ' ? 'x' : ' ') + m[3];
  }).join('\n');
}

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

function toFragment(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'b', 'i', 'code', 'pre', 'ul', 'ol', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'hr', 'del', 'sup', 'sub'],
    ALLOWED_ATTR: ['href', 'title', 'align', 'start'],
  });
  return tpl.content;
}

/**
 * Convierte Markdown en un fragmento DOM seguro. Las citas [1], [2][3] se vuelven
 * botones (onCite(n)). No toca el texto dentro de <code>/<pre>.
 */
export function renderMarkdown(text, { onCite, maxCite = 99 } = {}) {
  // gpt-oss cita con 【1】: se normaliza a [1] (también mientras llega el streaming)
  const src = String(text || '').replace(/【(\d+)[^】]*】/g, '[$1]');
  const frag = toFragment(marked.parse(src));

  if (onCite) {
    const walker = document.createTreeWalker(frag, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement?.closest('code, pre, a') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const nodes = [];
    while (walker.nextNode()) if (/\[\d+\]/.test(walker.currentNode.nodeValue)) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const parts = node.nodeValue.split(/(\[\d+\])/);
      const out = document.createDocumentFragment();
      for (const p of parts) {
        const m = p.match(/^\[(\d+)\]$/);
        const n = m ? parseInt(m[1], 10) : 0;
        if (m && n >= 1 && n <= maxCite) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'cite';
          b.textContent = n;
          b.onclick = () => onCite(n);
          out.appendChild(b);
        } else if (p) out.appendChild(document.createTextNode(p));
      }
      node.replaceWith(out);
    }
  }
  return frag;
}
