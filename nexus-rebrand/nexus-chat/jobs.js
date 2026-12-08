// The panel's side of background rendering: save the job in the gallery, then ask background.js to run it.
import { addItem, putItem, allItems } from './gallery.js';

export async function startJob({ kind, prompt, model, input }) {
  const item = await addItem({ kind, prompt, model, input, status: 'running', stage: 'Starting…', started: Date.now() });
  await runJob(item.id);
  return item;
}
export async function runJob(id) {
  const r = await chrome.runtime.sendMessage({ type: 'job-start', id });
  if (!r?.ok) throw new Error(r?.error || 'Could not start the job.');
}
export const cancelJob = (id) => chrome.runtime.sendMessage({ type: 'job-cancel', id });

// Jobs marked running that nothing is working on (the browser was quit) are marked as interrupted.
export async function listJobs() {
  const items = await allItems();
  const active = new Set((await chrome.runtime.sendMessage({ type: 'job-list' }).catch(() => null))?.ids || []);
  for (const x of items) {
    if (x.status === 'running' && !active.has(x.id) && Date.now() - x.started > 5000) {
      Object.assign(x, { status: 'error', stage: '', error: 'Interrupted: the browser was closed.' });
      await putItem(x);
    }
  }
  return items;
}
