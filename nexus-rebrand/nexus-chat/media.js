// Image and video generation, ported from the Nexus Discord bot. No DOM here: create.js (the Create tab) and tools.js use it.
// Images: Pollinations, Cloudflare Workers AI, NVIDIA. Videos: free Hugging Face Spaces (LTX, Wan, Wan-Animate) and Viggle (paid).
// Each key is only ever sent to its own service.
import { fail } from './providers.js';

export const IMAGE_MODELS = [
  ['community/scriptsnsenses-sys/flux-2-dev-free', 'Flux.2 Dev (Pollinations)'],
  ['black-forest-labs/flux.2-klein-4b', 'FLUX.2 Klein 4B official (Pollinations)'],
  ['community/marcosfrg/flux-1-schnell', 'Flux 1 Schnell (Pollinations)'],
  ['tongyi-mai/z-image-turbo', 'Z-Image Turbo (Pollinations)'],
  ['google/gemini-3.1-flash-lite-image', 'Gemini 3.1 Flash Lite Image (Pollinations)'],
  ['cloudflare:flux-2-klein-4b', 'FLUX.2 Klein 4B (Cloudflare)'],
  ['cloudflare:flux-1-schnell', 'Flux Schnell (Cloudflare)'],
  ['cloudflare:sdxl', 'Stable Diffusion XL (Cloudflare)'],
  ['cloudflare:dreamshaper', 'Dreamshaper 8 LCM (Cloudflare)'],
  ['nvidia:flux-3-image-klein', 'FLUX.3 Image Klein (NVIDIA)'],
  ['nvidia:flux-2-klein-4b', 'FLUX.2 Klein 4B (NVIDIA)'],
];
const CF = { 'flux-1-schnell': '@cf/black-forest-labs/flux-1-schnell', sdxl: '@cf/stabilityai/stable-diffusion-xl-base-1.0',
  dreamshaper: '@cf/lykon/dreamshaper-8-lcm', 'flux-2-klein-4b': '@cf/black-forest-labs/flux-2-klein-4b' };
const NV = { 'flux-3-image-klein': 'black-forest-labs/flux.3-image-klein', 'flux-2-klein-4b': 'black-forest-labs/flux.2-klein-4b' };
export const ASPECTS = { '1:1': [1024, 1024], '16:9': [1344, 768], '9:16': [768, 1344], '4:3': [1152, 896], '3:4': [896, 1152] };

export const VIDEO_PROVIDERS = [['huggingface', 'LTX (free, with sound)'], ['wan', 'Wan 2.2 (free)'], ['viggle', 'Viggle (paid credits)']];

export const MEDIA_DEFAULTS = {
  pollinationsKey: '', cfToken: '', cfAccount: '', nvidiaKey: '', hfToken: '', viggleKey: '',
  imageModel: IMAGE_MODELS[0][0], aspect: '1:1', videoProvider: 'huggingface', ratio: 'auto', seconds: 5,
  videoSpace: 'Lightricks/LTX-2.5', wanSpace: 'ahmed1245/vvvvv', animateSpace: 'hugging-apps/wan2-2-animate-2-14b',
};

const b64Blob = (b64, type = '') => {
  const s = String(b64).replace(/^data:[^,]*,/, ''), bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: type || sniff(bytes) });
};
const sniff = (b) => (b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x52 && b[1] === 0x49 ? 'image/webp' : 'image/png');
const blobB64 = async (blob) => { const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const typed = async (res) => { const bytes = new Uint8Array(await res.arrayBuffer()); if (!bytes.length) throw new Error('The service returned an empty file.'); const t = res.headers.get('content-type') || ''; return new Blob([bytes], { type: /^(image|video)\//.test(t) ? t : sniff(bytes) }); };
const need = (v, what) => { if (!v) throw new Error('Add your ' + what + ' under Create > Keys first.'); return v; };
const timed = (signal, ms) => AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(ms)]);

// Model IDs Pollinations has dropped. A saved default that is one of these goes back to the built-in default.
export const DEAD_MODELS = ['community/cloudcompile/flux-2-klein-4b'];

// What Pollinations offers right now (its list changes often): picture models only.
export async function pollinationsModels(m) {
  const res = await fetch('https://gen.pollinations.ai/image/models', { headers: m.pollinationsKey ? { authorization: 'Bearer ' + m.pollinationsKey } : {}, signal: AbortSignal.timeout(30000) });
  if (!res.ok) await fail(res);
  const j = await res.json();
  return (Array.isArray(j) ? j : j.data || [])
    .filter((x) => !x.output_modalities || x.output_modalities.includes('image'))
    .map((x) => (typeof x === 'string' ? x : x.name || x.id)).filter(Boolean).sort();
}
async function pollinationsFail(res, model) {
  if (res.status === 400 && /invalid model/i.test(await res.clone().text().catch(() => ''))) {
    throw new Error(`Pollinations no longer has the model "${model}". Do not retry. Pick another under Settings > Image and video (press "Load current Pollinations models").`);
  }
  await fail(res);
}

// ---------- images ----------
// -> { blob, note? }   note says when a reference picture could not be used.
export async function generateImage(m, { prompt, model, aspect = '1:1', reference = null, signal }) {
  prompt = String(prompt || '').trim();
  if (!prompt) throw new Error('Describe the picture first.');
  model = String(model || m.imageModel).trim();
  const [width, height] = ASPECTS[aspect] || ASPECTS['1:1'];
  const seed = Math.floor(Math.random() * 1e9) + 1;
  signal = timed(signal, 150000);

  if (model.startsWith('cloudflare:')) {
    const token = need(m.cfToken, 'Cloudflare API token'), account = need(m.cfAccount, 'Cloudflare account ID');
    const short = model.slice(11), id = CF[short];
    if (!id) throw new Error('Unknown Cloudflare model: ' + short);
    const headers = { authorization: 'Bearer ' + token };
    let body, note;
    if (short === 'flux-2-klein-4b') {
      body = new FormData(); body.append('prompt', prompt); body.append('width', width); body.append('height', height);
      if (reference) body.append('input_image_0', reference, 'reference.png');
    } else {
      const j = short === 'flux-1-schnell' ? { prompt, steps: 4 } : { prompt, seed, width, height };
      if (reference) { if (short === 'flux-1-schnell') note = 'This model cannot use a reference picture, so it was not sent.'; else j.image_b64 = await blobB64(reference); }
      headers['content-type'] = 'application/json'; body = JSON.stringify(j);
    }
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/run/${id}`, { method: 'POST', headers, body, signal });
    if (!res.ok) await fail(res);
    // Flux answers with JSON holding base64; SDXL and Dreamshaper answer with the raw picture.
    if ((res.headers.get('content-type') || '').includes('json')) {
      const j = await res.json();
      if (!j.result?.image) throw new Error(j.errors?.[0]?.message || 'Cloudflare returned no picture.');
      return { blob: b64Blob(j.result.image), note };
    }
    return { blob: await typed(res), note };
  }

  if (model.startsWith('nvidia:')) {
    const key = need(m.nvidiaKey, 'NVIDIA API key'), id = NV[model.slice(7)];
    if (!id) throw new Error('Unknown NVIDIA model: ' + model.slice(7));
    const klein = id.endsWith('flux.2-klein-4b');
    const res = await fetch('https://ai.api.nvidia.com/v1/genai/' + id, { method: 'POST', signal,
      headers: { authorization: 'Bearer ' + key, accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'Image Generation', prompt: prompt.slice(0, klein ? 10000 : 2000), width: 1024, height: 1024, cfg_scale: klein ? 0 : 3.5, samples: 1, seed, steps: klein ? 4 : 30 }) });
    if (!res.ok) await fail(res);
    const j = await res.json(), art = j.artifacts?.[0];
    if (art?.finishReason === 'CONTENT_FILTERED') throw new Error("NVIDIA's filter blocked this picture. Try a different prompt.");
    const b64 = art?.base64 || j.image || j.data?.[0]?.b64_json;
    if (!b64) throw new Error('NVIDIA returned no picture.');
    const note = [reference && 'NVIDIA cannot use your reference picture.', aspect !== '1:1' && 'NVIDIA only makes square pictures.'].filter(Boolean).join(' ');
    return { blob: b64Blob(b64), note: note || undefined };
  }

  const auth = { authorization: 'Bearer ' + need(m.pollinationsKey, 'Pollinations API key') };
  if (reference) {      // editing: the picture is uploaded with the request
    const form = new FormData();
    form.append('image', reference, 'reference.png'); form.append('prompt', prompt); form.append('model', model);
    form.append('size', `${width}x${height}`); form.append('safe', 'true,nsfw');
    const res = await fetch('https://gen.pollinations.ai/v1/images/edits', { method: 'POST', headers: auth, body: form, signal });
    if (!res.ok) await pollinationsFail(res, model);
    const d = (await res.json()).data?.[0];
    if (d?.b64_json) return { blob: b64Blob(d.b64_json) };
    if (d?.url) return { blob: await typed(await fetch(d.url, { signal })) };
    throw new Error('Pollinations returned no picture.');
  }
  const res = await fetch(`https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}?model=${encodeURIComponent(model)}&width=${width}&height=${height}&seed=${seed}&safe=true,nsfw`, { headers: auth, signal });
  if (!res.ok) await pollinationsFail(res, model);
  return { blob: await typed(res) };
}

// ---------- video ----------
const WORDS = { square: '1:1', vertical: '9:16', portrait: '9:16', horizontal: '16:9', landscape: '16:9', widescreen: '16:9', cinematic: '21:9' };
// null = let the model decide (or follow the picture). Throws on nonsense or anything past 3:1.
export function parseRatio(text) {
  let t = String(text || '').trim().toLowerCase();
  if (!t || t === 'auto') return null;
  t = WORDS[t] || t;
  const x = t.match(/^(\d+(?:\.\d+)?)\s*[:x/×]\s*(\d+(?:\.\d+)?)$/), w = x && +x[1], h = x && +x[2];
  if (!(w > 0 && h > 0)) throw new Error('Use a ratio like 16:9, 9:16, 1:1 or 1920x1080.');
  if (w / h > 3.001 || h / w > 3.001) throw new Error('Video ratios only go up to 3:1 (or 1:3).');
  return { w, h };
}
const shape = (ratio, size, fallback) => (ratio ? ratio.w / ratio.h : size?.width && size?.height ? size.width / size.height : fallback);
export function ltxSize(ratio, size) {      // multiples of 64, short side 512
  const r = shape(ratio, size, 1.5), long = Math.min(1536, Math.max(512, Math.round(512 * Math.max(r, 1 / r) / 64) * 64));
  return r >= 1 ? { width: long, height: 512 } : { width: 512, height: long };
}
export function wanSize(ratio, size) {      // about 832x480 worth of pixels, multiples of 32
  const r = shape(ratio, size, 832 / 480), snap = (n) => Math.min(1280, Math.max(320, Math.round(n / 32) * 32));
  return { width: snap(Math.sqrt(832 * 480 * r)), height: snap(Math.sqrt(832 * 480 / r)) };
}

// Gradio's HTTP API: upload files, queue a call, then read the result from an event stream.
const findUrl = (v) => { if (!v || typeof v !== 'object') return null; if (typeof v.url === 'string') return v.url; for (const x of Object.values(v)) { const u = findUrl(x); if (u) return u; } return null; };
async function spaceHost(space, headers, signal) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(space)) throw new Error('A Space is written like owner/name.');
  const res = await fetch(`https://huggingface.co/api/spaces/${space}/host`, { headers, signal });
  if (!res.ok) await fail(res);
  const host = new URL((await res.json()).host);
  if (host.protocol !== 'https:' || !host.hostname.endsWith('.hf.space')) throw new Error('That Space has an unexpected address.');
  return host.origin;
}
// build(upload) returns the inputs: an array (in order) or an object (by parameter name).
export async function gradioCall(host, endpoint, build, { headers = {}, signal } = {}) {
  const cfg = await fetch(host + '/config', { headers, signal });
  if (!cfg.ok) await fail(cfg);
  const api = host + ((await cfg.json()).api_prefix ?? '/gradio_api').replace(/\/$/, '');
  const upload = async (blob, name) => {
    if (!blob) return null;
    const form = new FormData(); form.append('files', blob, name);
    const res = await fetch(api + '/upload', { method: 'POST', headers, body: form, signal });
    if (!res.ok) await fail(res);
    return { path: (await res.json())[0], orig_name: name, meta: { _type: 'gradio.FileData' } };
  };
  let data = await build(upload);
  if (!Array.isArray(data)) {
    const res = await fetch(api + '/info', { headers, signal });
    if (!res.ok) await fail(res);
    const spec = (await res.json()).named_endpoints?.[endpoint];
    if (!spec) throw new Error('That Space no longer has the ' + endpoint + ' function.');
    data = spec.parameters.map((p) => (p.parameter_name in data ? data[p.parameter_name] : p.parameter_default));
  }
  const call = api + '/call' + endpoint;
  const start = await fetch(call, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ data }), signal });
  if (!start.ok) await fail(start);
  const { event_id: id } = await start.json();
  const res = await fetch(call + '/' + encodeURIComponent(id), { headers, signal });
  if (!res.ok) await fail(res);
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = '', event = '';
  for (;;) {
    const { done, value } = await reader.read();
    buf += done ? '\n' : dec.decode(value, { stream: true });
    const lines = buf.split(/\r?\n/); buf = lines.pop();
    for (const line of lines) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) {
        const text = line.slice(5).trim();
        if (event === 'complete') { reader.cancel().catch(() => {}); return JSON.parse(text); }
        if (event === 'error') {
          let why = ''; try { const j = JSON.parse(text); why = j?.message || j?.error || j?.title || (typeof j === 'string' ? j : ''); } catch { why = text; }
          throw new Error('Hugging Face failed: ' + (why || 'no details (often the free daily GPU quota: add a token under Keys, or try later)'));
        }
      }
    }
    if (done) throw new Error('Hugging Face closed the connection before finishing.');
  }
}

async function hfVideo(m, o, signal) {
  const { prompt, image, imageSize, motion, seconds, provider, ratio } = o;
  const headers = m.hfToken ? { authorization: 'Bearer ' + m.hfToken } : {};
  const wan = provider === 'wan', length = Math.min(Math.max(Math.round(seconds) || 5, 1), 5);
  const space = motion ? m.animateSpace : wan ? m.wanSpace : m.videoSpace;
  o.onStatus?.('Waiting for Hugging Face…');
  const host = await spaceHost(space, headers, signal);
  const data = await gradioCall(host, motion ? '/animate' : wan ? '/generate' : '/run', async (upload) => {
    const img = await upload(image, 'character.png');
    o.onStatus?.('Rendering. This can take a few minutes…');
    if (motion) return { image: img, driving_video: await upload(motion, 'motion.mp4'), prompt: prompt || 'a person', max_seconds: length };
    if (wan) { const s = wanSize(ratio, imageSize); return [prompt, '', img, s.height, s.width, length, 20, 5, -1]; }
    const s = ltxSize(ratio, imageSize);
    return [prompt || '', img, s.height, s.width, length, 42, 'conv', false, true, false];
  }, { headers, signal });
  const url = findUrl(data);
  if (!url) throw new Error('The demo finished but returned no video.');
  const res = await fetch(url, { headers: new URL(url).origin === host ? headers : {}, signal });
  if (!res.ok) await fail(res);
  const blob = await res.blob();
  return { blob: blob.type.startsWith('video/') ? blob : new Blob([blob], { type: 'video/mp4' }) };
}

const VIGGLE = 'https://apis.viggle.ai/v1';
async function viggleApi(m, path, init = {}) {
  const res = await fetch(VIGGLE + path, { ...init, headers: { authorization: 'Bearer ' + need(m.viggleKey, 'Viggle API key') } });
  if (!res.ok) await fail(res);
  return res.json();
}
// Wait for a Viggle job that was already paid for. Safe to call again with the same id.
export async function viggleWait(m, id, { signal, pollMs = 5000, timeoutMs = 20 * 60000 } = {}) {
  const end = Date.now() + timeoutMs;
  let misses = 0;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, pollMs));
    signal?.throwIfAborted();
    let s;
    try { s = await viggleApi(m, '/videos/' + encodeURIComponent(id), { signal }); misses = 0; }
    catch (e) { if (signal?.aborted || ++misses >= 5) throw e; continue; }
    if (s.status === 'failed' || s.status === 'cancelled') throw Object.assign(new Error(`Viggle render ${s.status}${s.error?.message ? ': ' + s.error.message : ''}`), { final: true });
    if (s.status === 'ready') {
      if (!s.video_url) throw new Error('Viggle finished without a video link.');
      try { const res = await fetch(s.video_url, { signal }); if (!res.ok) throw new Error(); return { blob: await res.blob(), url: s.video_url }; }
      catch { signal?.throwIfAborted(); return { url: s.video_url }; }
    }
  }
  throw new Error('Viggle is still rendering. Press "Check again" on it later.');
}
async function viggleVideo(m, o, signal) {
  const { prompt, image, motion, seconds, ratio } = o, form = new FormData();
  if (motion) {
    form.append('image', image, 'character.png'); form.append('motion_video', motion, 'motion.mp4');
  } else {
    form.append('prompt', prompt); form.append('quality', 'low'); form.append('resolution', '480p');
    form.append('duration_s', String(Math.min(Math.max(Math.round(seconds) || 5, 1), 30)));
    form.append('enhance', 'false'); form.append('watermark', 'false');
    if (image) form.append('first_frame_image', image, 'frame.png');
    else if (ratio) form.append('aspect_ratio', `${ratio.w}:${ratio.h}`);
  }
  // Never retried: a second POST would be charged again.
  const job = await viggleApi(m, motion ? '/renders' : '/videos', { method: 'POST', body: form, signal });
  if (!job.id) throw new Error('Viggle did not return a job id.');
  o.onJob?.(job.id);
  o.onStatus?.('Viggle is rendering…');
  return viggleWait(m, job.id, { signal });
}

// o: { prompt, image?: Blob, imageSize?, motion?: Blob, seconds, provider, ratio: string, signal, onStatus, onJob } -> { blob?, url? }
export async function generateVideo(m, o) {
  const prompt = String(o.prompt || '').trim();
  if (o.motion && !o.image) throw new Error('A motion video also needs a character picture.');
  if (!o.motion && !prompt) throw new Error('Describe the video first.');
  const opts = { ...o, prompt, ratio: parseRatio(o.ratio) };
  if (o.provider === 'viggle') return viggleVideo(m, opts, o.signal);
  return hfVideo(m, opts, timed(o.signal, 15 * 60000));
}
