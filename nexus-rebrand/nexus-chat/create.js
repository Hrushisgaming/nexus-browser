// The Create tab: make pictures and videos, keep them in a gallery on this computer.
import { h } from './md.js';
import { IMAGE_MODELS, ASPECTS, VIDEO_PROVIDERS } from './media.js';
import { removeItem, fileName } from './gallery.js';
import { startJob, runJob, cancelJob, listJobs } from './jobs.js';

const ENHANCE = {
  image: 'Rewrite the idea as one vivid prompt for an image generator: subject, setting, composition, lighting, style. Keep what the user asked for. Under 80 words. Reply with the prompt only.',
  video: 'Rewrite the idea as one prompt for a 5 second AI video: subject, action, camera movement, setting, lighting, sound. Keep what the user asked for. Under 80 words. Reply with the prompt only.',
};

// A <select> of image models, plus "Other" for typing any model ID.
export function modelPicker(value, onpick, live = []) {
  const all = [...IMAGE_MODELS, ...live.filter((v) => !IMAGE_MODELS.some(([x]) => x === v)).map((v) => [v, v + ' (Pollinations)'])];
  const known = all.some(([v]) => v === value);
  return h('select', { onchange: (e) => {
    let v = e.target.value;
    if (v === '__other') v = (window.prompt('Model ID (Pollinations, or cloudflare:… / nvidia:…):', value) || '').trim();
    onpick(v || value);
  } }, [...all, ...(known ? [] : [[value, value]]), ['__other', 'Other (type a model ID)…']].map(([v, t]) => h('option', { value: v, selected: v === value }, t)));
}

export function createStudio(root, { settings, save, toast, enhance }) {
  let mode = 'image', ref = null, motion = null;
  let model = null, engine = null;          // what is picked right now; null = use the default from Settings
  const M = () => settings().media;
  const set = (key, value) => { M()[key] = value; save(); };
  const select = (key, options, onchange) => h('select', { onchange: (e) => { set(key, e.target.value); onchange?.(); } }, options.map(([v, t]) => h('option', { value: v, selected: String(M()[key]) === String(v) }, t)));
  const field = (label, el, hint) => [h('label', {}, label), el, hint ? h('div', { class: 'hint' }, hint) : null];

  const prompt = h('textarea', { rows: 3, 'aria-label': 'Prompt' });
  const options = h('div', {}), status = h('div', { class: 'hint', 'aria-live': 'polite' }), list = h('div', { class: 'gallery' });
  const go = h('button', { class: 'btn pri wide', onclick: () => start() }, 'Generate');
  let before = null;
  const undo = h('button', { class: 'btn sm', style: 'display:none', onclick: () => { prompt.value = before; undo.style.display = 'none'; } }, 'Undo');
  const better = h('button', { class: 'btn sm', title: 'Your chat model rewrites the prompt with more detail', onclick: async () => {
    const idea = prompt.value.trim();
    if (!idea) return toast('Type a short idea first.');
    better.disabled = true; better.textContent = 'Enhancing…';
    try {
      const text = (await enhance(ENHANCE[mode], idea)).trim().replace(/^["“]|["”]$/g, '');
      if (!text) throw new Error('The model returned nothing.');
      before = idea; prompt.value = text; undo.style.display = '';
    } catch (e) { toast(String(e.message || e).slice(0, 160)); }
    better.disabled = false; better.textContent = 'Enhance prompt';
  } }, 'Enhance prompt');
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
  const shot = () => h('button', { class: 'btn sm', style: 'margin-top:8px' }, 'Use a screenshot as the picture');
  async function allowShot() {      // a button inside the panel needs this permission once; right-click and the shortcut do not
    return chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => false);
  }

  function renderOptions() {
    modes.replaceChildren(...[['image', 'Image'], ['video', 'Video']].map(([v, t]) => h('button', { class: mode === v ? 'on' : '', onclick: () => { mode = v; renderOptions(); } }, t)));
    prompt.placeholder = mode === 'image' ? 'Describe the picture you want' : 'Describe the video you want';
    let parts;
    const video = mode === 'video';
    if (!video) {
      parts = [field('Model', modelPicker(model || M().imageModel, (v) => { model = v; renderOptions(); }, M().liveModels)), field('Shape', select('aspect', Object.keys(ASPECTS).map((a) => [a, a]))),
        picker('Reference picture (optional)', 'image/*', ref, (v) => { ref = v; })];
    } else {
      const chosen = engine || M().videoProvider, viggle = chosen === 'viggle';
      const ratio = h('input', { value: M().ratio, list: 'ratios', onchange: (e) => set('ratio', e.target.value.trim() || 'auto') });
      parts = [field('Model', h('select', { onchange: (e) => { engine = e.target.value; renderOptions(); } }, VIDEO_PROVIDERS.map(([v, t]) => h('option', { value: v, selected: v === chosen }, t))), viggle ? 'Uses your paid Viggle credits.' : 'Public Hugging Face demos: they queue, and can change or go offline.'),
        field('Shape', ratio, 'auto, 16:9, 9:16, 1:1, 21:9, 1920x1080… up to 3:1.'), h('datalist', { id: 'ratios' }, ['auto', '16:9', '9:16', '1:1', '4:3', '21:9'].map((v) => h('option', { value: v }))),
        field('Length', select('seconds', (viggle ? [3, 5, 8, 10, 15, 30] : [1, 2, 3, 4, 5]).map((n) => [n, n + ' seconds']))),
        picker(motion ? 'Character picture' : 'Starting picture (optional)', 'image/*', ref, (v) => { ref = v; }),
        picker('Motion video (optional)', 'video/*', motion, (v) => { motion = v; }, 'Makes the character in your picture copy the moves in this video.' + (viggle ? ' Viggle bills the whole length of this video.' : ''))];
    }
    const grab = shot();
    grab.onclick = async () => { if (await allowShot()) chrome.runtime.sendMessage({ type: 'screenshot', dest: 'create' }).catch(() => {}); };
    options.replaceChildren(...parts.flat(2).filter(Boolean), grab);
  }

  const say = (text, bad = false) => { status.textContent = text; status.classList.toggle('bad', bad); };

  async function start() {
    const m = M(), text = prompt.value.trim(), kind = mode, chosen = kind === 'image' ? model || m.imageModel : engine || m.videoProvider;
    let seconds = +m.seconds || 5;
    if (!text && !(kind === 'video' && motion)) return say('Describe what you want first.', true);
    if (kind === 'video' && motion && !ref) return say('A motion video also needs a character picture.', true);
    if (kind === 'video' && chosen !== 'viggle') seconds = Math.min(seconds, 5);
    if (kind === 'video' && chosen === 'viggle') {
      if (motion && !(motion.duration <= 30.5)) return say('Viggle: use a motion video of 30 seconds or less.', true);
      if (!confirm(`This spends Viggle credits (about ${Math.ceil(motion ? motion.duration : seconds)} seconds of video). Go ahead?`)) return;
    }
    go.disabled = true;
    try {
      const input = kind === 'image' ? { aspect: m.aspect, image: ref?.file }
        : { image: ref?.file, imageSize: ref && { width: ref.width, height: ref.height }, motion: motion?.file, seconds, ratio: m.ratio };
      await startJob({ kind, prompt: text, model: chosen, input });
      say('Started. You can close the panel: you get a notification when it is ready.');
    } catch (e) { say(String(e.message || e), true); }
    go.disabled = false; refresh();
  }

  const urls = [];
  let drawing = 0;
  async function refresh() {
    const turn = ++drawing;
    let items;
    try { items = await listJobs(); } catch { list.replaceChildren(h('p', { class: 'hint' }, 'The gallery is not available in this window.')); return; }
    if (turn !== drawing) return;           // a newer redraw is on its way
    urls.splice(0).forEach(URL.revokeObjectURL);
    list.replaceChildren(...(items.length ? items.map(card) : [h('p', { class: 'hint' }, 'What you make shows up here, saved on this computer.')]));
  }
  function usePicture(blob, name, next) {
    ref = { file: new File([blob], name, { type: blob.type }) };
    mode = next; renderOptions(); root.scrollTop = 0;
    return measure(ref.file).then((size) => { Object.assign(ref, size); });
  }
  function card(item) {
    let src = item.url;
    if (item.blob) urls.push(src = URL.createObjectURL(item.blob));
    const running = item.status === 'running';
    const media = running ? h('div', { class: 'wait' }, item.stage || 'Working…', h('small', { 'data-since': item.started }, ''))
      : !src ? h('div', { class: 'hint bad' }, item.error || 'Nothing was made.')
        : item.kind === 'video' ? h('video', { src, controls: true, preload: 'metadata' }) : h('img', { src, alt: item.prompt });
    const check = () => runJob(item.id).then(refresh, (e) => toast(String(e.message || e)));
    return h('div', { class: 'card shot' }, media, h('div', { class: 'cap', title: item.prompt }, item.prompt || 'Motion video'),
      h('div', { class: 'acts' },
        running ? h('button', { onclick: () => cancelJob(item.id) }, 'Cancel')
          : item.blob ? h('a', { href: src, download: fileName(item) }, 'Download') : src ? h('a', { href: src, target: '_blank', rel: 'noreferrer' }, 'Open (link expires)')
            : item.jobId ? h('button', { onclick: check }, 'Check again') : null,
        h('button', { onclick: () => { prompt.value = item.prompt; mode = item.kind; renderOptions(); root.scrollTop = 0; } }, 'Reuse prompt'),
        item.blob && item.kind === 'image' ? h('button', { onclick: () => usePicture(item.blob, fileName(item), 'video').then(renderOptions) }, 'Animate') : null,
        running ? null : h('button', { onclick: async () => { await removeItem(item.id); refresh(); } }, 'Delete')));
  }
  setInterval(() => { for (const el of list.querySelectorAll('[data-since]')) el.textContent = Math.round((Date.now() - el.dataset.since) / 1000) + 's'; }, 1000);
  chrome.runtime.onMessage.addListener((msg) => { if (msg?.type === 'job-changed' && list.isConnected) refresh(); });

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
    mode: () => mode,
    // A picture from the right-click menu or a screenshot.
    async use(blob, next) { await usePicture(blob, 'picture.' + (blob.type.split('/')[1] || 'png'), next); renderOptions(); prompt.focus(); },
    show() {      // rebuilt each time so imported settings show up
      renderOptions();
      root.replaceChildren(h('div', { class: 'set' }, modes, prompt, h('div', { class: 'row' }, better, undo), options, h('div', { class: 'go' }, go), status, keys(), h('h3', {}, 'Gallery'), list));
      refresh();
    },
  };
}
