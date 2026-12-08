// "Screenshot and ask": drag a box on the page, then the visible tab is captured and handed to the panel to crop.

// Runs inside the web page. Resolves with the box (in page-window pixels) or null if cancelled.
function pickArea() {
  return new Promise((resolve) => {
    document.getElementById('nexus-shot')?.remove();
    const root = document.createElement('div'); root.id = 'nexus-shot';
    root.style.cssText = 'position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:rgba(0,0,0,.25);user-select:none;touch-action:none';
    const box = document.createElement('div');
    box.style.cssText = 'position:absolute;border:2px solid #7fb3d5;background:rgba(255,255,255,.15);display:none';
    const tip = document.createElement('div');
    tip.textContent = 'Drag to select. Click once for the whole screen. Esc to cancel.';
    tip.style.cssText = 'position:absolute;top:12px;left:50%;transform:translateX(-50%);background:#222;color:#fff;font:13px sans-serif;padding:6px 12px;border-radius:8px;white-space:nowrap';
    root.append(box, tip); document.documentElement.append(root);
    let start = null, rect = null;
    const done = (value) => {
      root.remove(); removeEventListener('keydown', key, true);
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(value)));      // let the overlay disappear first
    };
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); } };
    addEventListener('keydown', key, true);
    root.onpointerdown = (e) => { start = { x: e.clientX, y: e.clientY }; root.setPointerCapture(e.pointerId); };
    root.onpointermove = (e) => {
      if (!start) return;
      rect = { x: Math.min(start.x, e.clientX), y: Math.min(start.y, e.clientY), w: Math.abs(e.clientX - start.x), h: Math.abs(e.clientY - start.y) };
      Object.assign(box.style, { display: 'block', left: rect.x + 'px', top: rect.y + 'px', width: rect.w + 'px', height: rect.h + 'px' });
    };
    root.onpointerup = () => {
      if (!start) return;
      const whole = !rect || rect.w < 8 || rect.h < 8;
      done({ ...(whole ? { x: 0, y: 0, w: innerWidth, h: innerHeight } : rect), vw: innerWidth });
    };
  });
}

export async function screenshot(tab, dest = 'chat') {
  const give = (value) => chrome.storage.session.set({ inbox: { ...value, ts: Date.now() } });
  try {
    if (!tab || !/^(https?|file):/.test(tab.url || tab.pendingUrl || 'https:')) throw new Error('Open a normal web page first.');
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pickArea });
    if (!r?.result) return;
    const image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 92 });
    await give({ mode: 'shot', image, rect: r.result, dest });
  } catch (e) {
    await give({ mode: 'problem', text: 'Screenshot failed: ' + String(e.message || e) });
  }
}
