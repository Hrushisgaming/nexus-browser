// Runs image and video jobs so they carry on with the side panel closed. An offscreen page only has chrome.runtime,
// so jobs are read from and written to the gallery database, and keys arrive with each message from background.js.
import { generateImage, generateVideo, viggleWait } from './media.js';
import { getItem, putItem } from './gallery.js';

const running = new Map();      // item id -> AbortController
const tell = (msg) => chrome.runtime.sendMessage(msg).catch(() => {});

async function run(id, m) {
  if (running.has(id)) return;
  const abort = new AbortController();
  running.set(id, abort);
  let item = await getItem(id);
  const save = async (patch) => {
    if (!(await getItem(id))) return;            // deleted while it was rendering
    item = { ...item, ...patch };
    await putItem(item);
    tell({ type: 'job-changed', id });
  };
  try {
    if (!item) return;
    await save({ status: 'running', stage: 'Starting…', error: '', started: Date.now() });
    const i = item.input || {}, signal = abort.signal;
    let out;
    if (item.jobId) out = await viggleWait(m, item.jobId, { signal });      // already paid for: only wait
    else if (item.kind === 'image') out = await generateImage(m, { prompt: item.prompt, model: item.model, aspect: i.aspect, reference: i.image, signal });
    else out = await generateVideo(m, { ...i, prompt: item.prompt, provider: item.model, signal,
      onStatus: (stage) => save({ stage }), onJob: (jobId) => save({ jobId }) });
    await save({ ...out, status: 'done', stage: '', input: null });
    tell({ type: 'job-notify', ok: true, kind: item.kind, prompt: item.prompt });
  } catch (e) {
    const cancelled = abort.signal.aborted;
    const error = cancelled ? (item.jobId ? 'Stopped waiting. Viggle keeps rendering.' : 'Cancelled.') : String(e.message || e);
    await save({ status: 'error', stage: '', error, ...(e.final ? { jobId: null } : {}) });
    if (!cancelled) tell({ type: 'job-notify', ok: false, kind: item.kind, prompt: item.prompt, error });
  } finally {
    running.delete(id);
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.target !== 'offscreen') return false;
  if (msg.type === 'run') run(msg.id, msg.media);
  else if (msg.type === 'cancel') running.get(msg.id)?.abort();
  reply([...running.keys()]);
  return false;
});
