// The Create tab: make pictures and videos, keep them in a gallery on this computer.
import { h } from './md.js';
import { IMAGE_MODELS, ASPECTS, VIDEO_PROVIDERS, generateImage, generateVideo, viggleWait } from './media.js';
import { addItem, putItem, allItems, removeItem, fileName } from './gallery.js';

export function createStudio(root, { settings, save, toast }) {
  let mode = 'image', ref = null, motion = null, job = null;
  const M = () => settings().media;
  const set = (key, value) => { M()[key] = value; save(); };
  const select = (key, options, onchange) => h('select', { onchange: (e) => { set(key, e.target.value); onchange?.(); } }, options.map(([v, t]) => h('option', { value: v, selected: String(M()[key]) === String(v) }, t)));
  const field = (label, el, hint) => [h('label', {}, label), el, hint ? h('div', { class: 'hint' }, hint) : null];

  const prompt = h('textarea', { rows: 3, 'aria-label': 'Prompt' });
  const options = h('div', {}), status = h('div', { class: 'hint', 'aria-live': 'polite' }), list = h('div', { class: 'gallery' });
  const go = h('button', { class: 'btn pri wide', onclick: () => (job ? job.abort() : start()) }, 'Generate');
  const modes = h('div', { class: 'seg' });

  const measure = (file) => new Promise((resolve) => {
    const url = URL.createObjectURL(file), video = file.type.startsWith('video/'), el = document.createElement(video ? 'video' : 'img');
    const done = (v) => { URL.revokeObjectURL(url); resolve(v); };
    el[video ? 'onloadedmetadata' : 'onload'] = () => done({ width: el.videoWidth || el.naturalWidth, height: el.videoHeight || el.naturalHeight, duration: el.duration });
    el.onerror = () => done({});
    el.src = url;
  });
  function picker(label, accept, current, put, hint) {
    const input = h('input', { type: 'file', accept, style: 'display:none', onchange: async (e) => { const f = e.target.files[0]; if (f) { put({ file: f, ...(await measure(f)) }); renderOptions(); } } });
    return [h('label', {}, label), h('div', { class: 'row' },
      h('button', { class: 'btn sm', onclick: () => input.click() }, current ? 'Change' : 'Choose file'),
      current ? h('span', { class: 'att ro' }, current.file.name) : null,
      current ? h('button', { class: 'btn sm', onclick: () => { put(null); renderOptions(); } }, 'Remove') : null), input, hint ? h('div', { class: 'hint' }, hint) : null];
  }

  function renderOptions() {
    modes.replaceChildren(...[['image', 'Image'], ['video', 'Video']].map(([v, t]) => h('button', { class: mode === v ? 'on' : '', onclick: () => { mode = v; renderOptions(); } }, t)));
    prompt.placeholder = mode === 'image' ? 'Describe the picture you want' : 'Describe the video you want';
    let parts;
    if (mode === 'image') {
      const known = IMAGE_MODELS.some(([v]) => v === M().imageModel);
      const models = h('select', { onchange: (e) => {
        let v = e.target.value;
        if (v === '__other') v = (window.prompt('Model ID (Pollinations, or cloudflare:… / nvidia:…):', M().imageModel) || '').trim();
        if (v) set('imageModel', v);
        renderOptions();
      } }, [...IMAGE_MODELS, ...(known ? [] : [[M().imageModel, M().imageModel]]), ['__other', 'Other (type a model ID)…']].map(([v, t]) => h('option', { value: v, selected: v === M().imageModel }, t)));
      parts = [field('Model', models), field('Shape', select('aspect', Object.keys(ASPECTS).map((a) => [a, a]))),
        picker('Reference picture (optional)', 'image/*', ref, (v) => { ref = v; })];
    } else {
      const viggle = M().videoProvider === 'viggle';
      const ratio = h('input', { value: M().ratio, list: 'ratios', onchange: (e) => set('ratio', e.target.value.trim() || 'auto') });
      parts = [field('Engine', select('videoProvider', VIDEO_PROVIDERS, renderOptions), viggle ? 'Uses your paid Viggle credits.' : 'Public Hugging Face demos: they queue, and can change or go offline.'),
        field('Shape', ratio, 'auto, 16:9, 9:16, 1:1, 21:9, 1920x1080… up to 3:1.'), h('datalist', { id: 'ratios' }, ['auto', '16:9', '9:16', '1:1', '4:3', '21:9'].map((v) => h('option', { value: v }))),
        field('Length', select('seconds', (viggle ? [3, 5, 8, 10, 15, 30] : [1, 2, 3, 4, 5]).map((n) => [n, n + ' seconds']))),
        picker(motion ? 'Character picture' : 'Starting picture (optional)', 'image/*', ref, (v) => { ref = v; }),
        picker('Motion video (optional)', 'video/*', motion, (v) => { motion = v; }, 'Makes the character in your picture copy the moves in this video.' + (viggle ? ' Viggle bills the whole length of this video.' : ''))];
    }
    options.replaceChildren(...parts.flat(2).filter(Boolean));
  }

  const busy = (on) => { go.textContent = on ? 'Cancel' : 'Generate'; go.classList.toggle('danger', on); go.classList.toggle('pri', !on); };

  async function start() {
    const m = M(), text = prompt.value.trim(), kind = mode;
    let seconds = +m.seconds || 5, pending = null;
    if (kind === 'video' && m.videoProvider !== 'viggle') seconds = Math.min(seconds, 5);
    if (kind === 'video' && m.videoProvider === 'viggle') {
      if (motion && !(motion.duration <= 30.5)) return toast('Viggle: use a motion video of 30 seconds or less.');
      if (!confirm(`This spends Viggle credits (about ${Math.ceil(motion ? motion.duration : seconds)} seconds of video). Go ahead?`)) return;
    }
    job = new AbortController(); busy(true);
    const began = Date.now();
    let stage = kind === 'image' ? 'Making your picture…' : 'Starting…';
    const tick = setInterval(() => { status.textContent = `${stage} ${Math.round((Date.now() - began) / 1000)}s`; }, 1000);
    status.textContent = stage; status.classList.remove('bad');
    try {
      if (kind === 'image') {
        const out = await generateImage(m, { prompt: text, model: m.imageModel, aspect: m.aspect, reference: ref?.file, signal: job.signal });
        await addItem({ kind, prompt: text, model: m.imageModel, blob: out.blob });
        status.textContent = out.note || 'Done.';
      } else {
        const out = await generateVideo(m, { prompt: text, image: ref?.file, imageSize: ref, motion: motion?.file, seconds, provider: m.videoProvider, ratio: m.ratio, signal: job.signal,
          onStatus: (s) => { stage = s; }, onJob: async (id) => { pending = await addItem({ kind, prompt: text, model: 'viggle', jobId: id }); refresh(); } });
        if (pending) await putItem({ ...pending, ...out }); else await addItem({ kind, prompt: text, model: m.videoProvider, ...out });
        status.textContent = 'Done.';
      }
    } catch (e) {
      if (pending && e.final) await removeItem(pending.id);
      const cancelled = job.signal.aborted;
      status.textContent = cancelled ? (pending ? 'Stopped waiting. Viggle keeps rendering: use "Check again" below.' : 'Cancelled.') : String(e.message || e);
      status.classList.toggle('bad', !cancelled);
    }
    clearInterval(tick); job = null; busy(false); refresh();
  }

  const urls = [];
  async function refresh() {
    let items;
    try { items = await allItems(); } catch { list.replaceChildren(h('p', { class: 'hint' }, 'The gallery is not available in this window.')); return; }
    urls.splice(0).forEach(URL.revokeObjectURL);
    list.replaceChildren(...(items.length ? items.map(card) : [h('p', { class: 'hint' }, 'What you make shows up here, saved on this computer.')]));
  }
  function card(item) {
    let src = item.url;
    if (item.blob) urls.push(src = URL.createObjectURL(item.blob));
    const media = !src ? h('div', { class: 'hint' }, 'Still rendering on Viggle.') : item.kind === 'video' ? h('video', { src, controls: true, preload: 'metadata' }) : h('img', { src, alt: item.prompt });
    const check = async (e) => {
      const b = e.target; b.disabled = true; b.textContent = 'Checking…';
      try { await putItem({ ...item, ...(await viggleWait(M(), item.jobId, { pollMs: 1000 })) }); refresh(); }
      catch (err) { toast(String(err.message || err)); if (err.final) { await removeItem(item.id); refresh(); } else { b.disabled = false; b.textContent = 'Check again'; } }
    };
    return h('div', { class: 'card shot' }, media, h('div', { class: 'cap', title: item.prompt }, item.prompt || 'Motion video'),
      h('div', { class: 'acts' },
        item.blob ? h('a', { href: src, download: fileName(item) }, 'Download') : src ? h('a', { href: src, target: '_blank', rel: 'noreferrer' }, 'Open (link expires)') : h('button', { onclick: check }, 'Check again'),
        h('button', { onclick: () => { prompt.value = item.prompt; mode = item.kind; renderOptions(); root.scrollTop = 0; } }, 'Reuse prompt'),
        item.blob && item.kind === 'image' ? h('button', { onclick: () => { ref = { file: new File([item.blob], fileName(item), { type: item.blob.type }) }; mode = 'video'; measure(ref.file).then((s) => { Object.assign(ref, s); renderOptions(); }); root.scrollTop = 0; } }, 'Animate') : null,
        h('button', { onclick: async () => { await removeItem(item.id); refresh(); } }, 'Delete')));
  }

  const key = (name, label, hint) => field(label, h('input', { type: 'password', value: M()[name], autocomplete: 'off', onchange: (e) => { set(name, e.target.value.trim()); toast('Saved'); } }), hint);
  const text = (name, label) => field(label, h('input', { value: M()[name], autocomplete: 'off', onchange: (e) => { set(name, e.target.value.trim()); toast('Saved'); } }));
  function keys() {
    return h('details', {}, h('summary', {}, 'Keys'),
      h('div', { class: 'hint' }, 'The same services the Nexus bot uses. Add only the ones you want. Keys stay in this browser profile.'),
      [key('pollinationsKey', 'Pollinations API key', 'enter.pollinations.ai'), key('cfToken', 'Cloudflare API token'), text('cfAccount', 'Cloudflare account ID'),
        key('nvidiaKey', 'NVIDIA API key', 'build.nvidia.com'), key('hfToken', 'Hugging Face token (optional, bigger free video quota)'), key('viggleKey', 'Viggle API key (paid)'),
        text('videoSpace', 'LTX Space'), text('wanSpace', 'Wan Space'), text('animateSpace', 'Motion (Wan-Animate) Space')].flat(2).filter(Boolean));
  }

  return {
    show() {      // rebuilt each time so imported settings show up; a running job keeps going
      renderOptions();
      root.replaceChildren(h('div', { class: 'set' }, modes, prompt, options, h('div', { class: 'go' }, go), status, keys(), h('h3', {}, 'Gallery'), list));
      refresh();
    },
  };
}
