const $ = (id) => document.getElementById(id);
const LABELS = {
  unpaired: "Not paired",
  connecting: "Connecting…",
  connected: "Connected",
  disconnected: "Disconnected",
};
const HINTS = {
  core: "In Nexus Core, ask for a pairing code (or open the Nexus Connect setup screen), then enter the 6 digits here.",
  nex: "In Terminal run  nex browser pair  and enter the code it prints. Keep that window open until it says Paired.",
};

function ask(msg) {
  return new Promise((resolve) => chrome.runtime.sendMessage(msg, (r) => resolve(r || { ok: false, error: chrome.runtime.lastError?.message || "No response" })));
}
function showError(text) { $("error").textContent = text || ""; }
function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) e.append(k);
  return e;
}

let currentTab = null;
let state = null;
const drafts = { core: {}, nex: {} };   // keep typed code/address while status updates redraw the cards

// ---------------------------------------------------------------- connections
function linkCard(L) {
  const d = drafts[L.id];
  const shown = state.paused && L.paired && L.status === "connected" ? "paused" : L.status;
  const label = shown === "paused" ? "Paused" : LABELS[L.status] || L.status;
  const card = el("div", { className: "card link" });
  card.append(el("div", { className: "status" }, el("span", { className: "dot " + shown }), el("span", { textContent: L.label }),
    el("span", { className: "muted", textContent: label })));
  if (L.detail) card.append(el("p", { className: "detail", textContent: L.detail }));
  if (L.paired) {
    card.append(el("div", { className: "row" }, el("span", { textContent: "Browser name" }), el("b", { textContent: L.deviceName || L.deviceId })));
    card.append(el("div", { className: "row" }, el("span", { textContent: "Address" }), el("b", { textContent: L.host })));
    const re = el("button", { textContent: "Reconnect" });
    re.onclick = async () => { showError(""); const r = await ask({ cmd: "reconnect", target: L.id }); if (!r.ok) showError(r.error); };
    const un = el("button", { className: "danger", textContent: "Disconnect & forget" });
    un.onclick = async () => { const r = await ask({ cmd: "unpair", target: L.id }); if (!r.ok) showError(r.error); };
    card.append(el("div", { className: "buttons" }, re, un));
  } else {
    const code = el("input", { id: "code-" + L.id, className: "code", inputMode: "numeric", maxLength: 7, placeholder: "000 000", autocomplete: "off", spellcheck: false, value: d.code || "" });
    code.oninput = () => {
      const digits = code.value.replace(/\D/g, "").slice(0, 6);
      code.value = d.code = digits.length > 3 ? digits.slice(0, 3) + " " + digits.slice(3) : digits;
    };
    const host = el("input", { placeholder: L.host, autocomplete: "off", spellcheck: false, value: d.host ?? L.host });
    host.oninput = () => { d.host = host.value; };
    const btn = el("button", { className: "primary", textContent: "Connect" });
    const go = async () => {
      showError("");
      btn.disabled = true; btn.textContent = "Connecting…";
      const r = await ask({ cmd: "pair", target: L.id, code: code.value, host: host.value });
      btn.disabled = false; btn.textContent = "Connect";
      if (!r.ok) return showError(r.error);
      d.code = "";
      loadAll();
    };
    btn.onclick = go;
    code.onkeydown = (e) => { if (e.key === "Enter") go(); };
    card.append(el("label", { textContent: `Pairing code from ${L.label}` }), code,
      el("details", {}, el("summary", { textContent: "Advanced" }), el("label", { textContent: `${L.label} address` }), host),
      btn, el("p", { className: "hint", textContent: HINTS[L.id] }));
  }
  return card;
}

function render(s) {
  state = s;
  const box = $("links");
  const focus = document.activeElement && document.activeElement.id;
  const pos = document.activeElement && document.activeElement.selectionStart;
  box.textContent = "";
  for (const L of Object.values(s.links)) box.append(linkCard(L));
  if (focus && $(focus)) { $(focus).focus(); try { $(focus).setSelectionRange(pos, pos); } catch (_) { /* not a text field */ } }
  const any = Object.values(s.links).some((L) => L.paired);
  $("pairedView").hidden = !any;
  $("pause").checked = !!s.paused;
  const core = s.links.core;
  $("sendPage").disabled = $("sendSel").disabled = !(core.paired && core.status === "connected");
}

$("pause").addEventListener("change", async (e) => {
  const r = await ask({ cmd: "setPaused", paused: e.target.checked });
  if (r.ok) render(r);
});

// ---------------------------------------------------------------- this tab
async function loadTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  currentTab = tab || null;
  if (!tab) { $("tabNote").textContent = "No tab is open."; $("shareBtn").hidden = true; return; }
  const r = await ask({ cmd: "getTabState", tabId: tab.id });
  const t = r.ok && r.tab;
  if (!t) return;
  $("tabHost").textContent = t.host ? `· ${t.host}` : "";
  $("shareBtn").hidden = false;
  $("shareBtn").disabled = false;
  if (t.restricted) {
    $("tabNote").textContent = "Chrome doesn't let extensions control this kind of page.";
    $("shareBtn").hidden = true;
  } else if (t.blocked) {
    $("tabNote").textContent = `${t.blocked} Nexus can't use it.`;
    $("shareBtn").hidden = true;
  } else if (t.shared) {
    $("tabNote").textContent = "Nexus can use this tab (it's in the “Nexus” tab group).";
    $("shareBtn").textContent = "Stop sharing this tab";
    $("shareBtn").dataset.mode = "unshare";
  } else {
    $("tabNote").textContent = "Nexus can't see or touch this tab unless you share it.";
    $("shareBtn").textContent = "Let Nexus use this tab";
    $("shareBtn").dataset.mode = "share";
  }
}
$("shareBtn").addEventListener("click", async () => {
  if (!currentTab) return;
  showError("");
  const r = await ask({ cmd: $("shareBtn").dataset.mode === "unshare" ? "unshareTab" : "shareTab", tabId: currentTab.id });
  if (!r.ok) showError(r.error);
  loadTab(); loadActivity();
});

// ---------------------------------------------------------------- send to nexus
async function sendNow(kind) {
  if (!currentTab) return;
  $("sendMsg").textContent = "Sending…";
  const r = await ask({ cmd: "sendToNexus", kind, tabId: currentTab.id, note: $("note").value });
  if (r.ok) { $("sendMsg").textContent = `Sent ${kind === "selection" ? "your selection" : "this page"} to Nexus Core.`; $("note").value = ""; }
  else $("sendMsg").textContent = r.error || "Couldn't send that.";
  loadActivity();
}
$("sendPage").addEventListener("click", () => sendNow("page"));
$("sendSel").addEventListener("click", () => sendNow("selection"));

// ---------------------------------------------------------------- settings
let settings = null;
function renderSettings() {
  if (!settings) return;
  $("scope").checked = settings.scope === "all_tabs";
  $("realInput").checked = settings.realInput;
  $("confirmRisky").checked = settings.confirmRisky;
  $("confirmScripts").checked = settings.confirmScripts;
  $("siteMode").value = settings.siteMode;
  $("siteList").value = (settings.siteMode === "allowlist" ? settings.allowlist : settings.blocklist).join("\n");
}
async function loadSettings() {
  const r = await ask({ cmd: "getSettings" });
  if (r.ok) { settings = r.settings; renderSettings(); }
}
async function patchSettings(patch, message = "Saved.") {
  const r = await ask({ cmd: "saveSettings", patch });
  if (!r.ok) { $("settingsMsg").textContent = r.error; return; }
  settings = r.settings;
  renderSettings();
  $("settingsMsg").textContent = message;
  loadTab();
}
$("scope").addEventListener("change", (e) => patchSettings({ scope: e.target.checked ? "all_tabs" : "agent_tabs" }));
$("realInput").addEventListener("change", (e) => patchSettings({ realInput: e.target.checked }));
$("confirmRisky").addEventListener("change", (e) => patchSettings({ confirmRisky: e.target.checked }));
$("confirmScripts").addEventListener("change", (e) => patchSettings({ confirmScripts: e.target.checked }));
$("siteMode").addEventListener("change", (e) => {
  // Show the list for the chosen mode; it is saved with the button.
  const mode = e.target.value;
  $("siteList").value = (mode === "allowlist" ? settings.allowlist : settings.blocklist).join("\n");
  patchSettings({ siteMode: mode }, mode === "allowlist" ? "Nexus may now use only the listed sites." : "Nexus may now use every site except the listed ones.");
});
$("saveSites").addEventListener("click", () => {
  const list = $("siteList").value.split(/[\s,]+/).filter(Boolean);
  const key = $("siteMode").value === "allowlist" ? "allowlist" : "blocklist";
  patchSettings({ [key]: list, siteMode: $("siteMode").value }, "Site list saved.");
});

// ---------------------------------------------------------------- activity
const OUTCOME_ICON = { ok: "•", error: "!", denied: "✕", blocked: "⛔" };
async function loadActivity() {
  const r = await ask({ cmd: "getActivity" });
  if (!r.ok) return;
  const entries = r.entries.slice().reverse().slice(0, 60);
  $("activityCount").textContent = r.entries.length ? `(${r.entries.length})` : "";
  const list = $("activity");
  list.textContent = "";
  if (!entries.length) {
    const li = document.createElement("li"); li.className = "muted"; li.textContent = "Nothing yet."; list.appendChild(li); return;
  }
  for (const e of entries) {
    const li = document.createElement("li");
    li.className = "act " + e.outcome;
    const when = new Date(e.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const head = document.createElement("span");
    head.textContent = `${OUTCOME_ICON[e.outcome] || "•"} ${when}  ${e.summary}` + (e.host ? ` · ${e.host}` : "");
    li.appendChild(head);
    if (e.detail && e.outcome !== "ok") { const d = document.createElement("small"); d.textContent = e.detail; li.appendChild(d); }
    list.appendChild(li);
  }
}
$("clearActivity").addEventListener("click", async () => { await ask({ cmd: "clearActivity" }); loadActivity(); });

// ---------------------------------------------------------------- shortcut hint
async function loadShortcut() {
  try {
    const cmds = await chrome.commands.getAll();
    const c = cmds.find((x) => x.name === "toggle-pause");
    $("pauseKey").textContent = c && c.shortcut ? c.shortcut : "not set (chrome://extensions/shortcuts)";
  } catch (_) { /* leave default */ }
}

function loadAll() { loadTab(); loadSettings(); loadActivity(); loadShortcut(); }

chrome.runtime.onMessage.addListener((m) => {
  if (!m) return;
  if (m.event === "status") render(m);
  if (m.event === "activity") loadActivity();
  if (m.event === "toast" && m.error) $("sendMsg").textContent = m.error;
});
ask({ cmd: "getStatus" }).then((r) => { if (r.ok) { render(r); loadAll(); } else showError(r.error); });
