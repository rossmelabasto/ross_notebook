// outbox.js — bandeja de salida: textos, fotos y notas de voz se guardan en el dispositivo y se mandan en orden.
// Sobreviven a cerrar la app y a quedarse sin conexión. Cada envío lleva un identificador: si se repite, el
// servidor devuelve el mensaje que ya guardó en vez de duplicarlo.
import { state, api, toast } from './core.js';
import { t } from './i18n.js';
import { jobAll, jobDelete, jobPut } from './store.js';

let jobs = [];
let busy = false;
let retryTimer = null;
let retryMs = 5000;
let listener = { added() {}, settled() {}, changed() {} };

export const setOutboxListener = (l) => { listener = l; };
export const pendingJobs = (noteId) => jobs.filter((j) => noteId === undefined || j.noteId === noteId);

// crypto.randomUUID solo existe en https/localhost; getRandomValues, en todos lados
const newId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Mensajes provisorios que se ven en el hilo mientras el envío sale */
export function tempsOf(job) {
  const base = { temp: true, job, created_at: job.at };
  if (job.kind === 'text') return job.texts.map((content, i) => ({ ...base, id: `${job.cid}-${i}`, kind: 'text', content }));
  return job.files.map((f, i) => ({ ...base, id: `${job.cid}-${i}`, kind: job.kind === 'images' ? 'image' : 'audio', file: f }));
}

export async function loadOutbox() {
  const mine = (await jobAll()).filter((j) => j.user === state.user.username);
  jobs = mine.sort((a, b) => a.seq - b.seq);
  pump();
}

export function enqueue(noteId, { kind = 'text', texts = null, files = null }) {
  const job = { cid: newId(), seq: Date.now() + Math.random(), user: state.user.username, noteId, kind, texts, files, at: new Date().toISOString(), error: null };
  jobs.push(job);
  jobPut(job);
  listener.added(job);
  pump();
  return job;
}

export function retryJob(job) {
  job.error = null;
  listener.changed(job);
  pump();
}

export function discardJob(job) {
  jobs = jobs.filter((j) => j !== job);
  jobDelete(job.cid);
}

function send(job) {
  const url = `/api/notes/${job.noteId}`;
  if (job.kind === 'text') {
    return api(`${url}/messages`, { method: 'POST', body: { content: job.texts, client_ids: job.texts.map((_, i) => `${job.cid}-${i}`) } });
  }
  const fd = new FormData();
  fd.append('client_id', job.cid);
  for (const f of job.files) fd.append(job.kind === 'images' ? 'images' : 'audio', f, f.name);
  return api(`${url}/${job.kind === 'images' ? 'images' : 'audio'}`, { method: 'POST', body: fd });
}

// sin red, servidor reiniciando o demasiado rápido: se espera y se vuelve a intentar solo
const temporary = (e) => e.status === 0 || e.status === 429 || e.status === 401 || e.status >= 500;

async function pump() {
  if (busy) return;
  busy = true;
  clearTimeout(retryTimer);
  try {
    for (;;) {
      const job = jobs.find((j) => !j.error);
      if (!job || state.user?.username !== job.user) break;
      try {
        const r = await send(job);
        discardJob(job);
        retryMs = 5000;
        listener.settled(job, r.messages);
      } catch (e) {
        if (temporary(e)) {
          job.waiting = true;
          listener.changed(job);
          retryTimer = setTimeout(pump, retryMs);
          retryMs = Math.min(retryMs * 2, 60_000);
          break;
        }
        job.error = e.message;
        jobPut(job);
        listener.changed(job);
        if (state.current?.id !== job.noteId) toast(`${t('compose.failed')}: ${e.message}`, 'error');
      }
    }
  } finally {
    busy = false;
  }
}

const wake = () => { retryMs = 5000; pump(); };
window.addEventListener('online', wake);
document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
