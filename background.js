// Service worker: turns triggers (toolbar, shortcuts, context menu) into
// screenshot → decode (offscreen) → clipboard → tiny in-page feedback.

const OFFSCREEN_URL = "offscreen.html";

// ── Offscreen document (decoder + clipboard) ────────────────────────────────

let creating = null;
async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)],
  });
  if (existing.length) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: ["CLIPBOARD", "BLOBS"],
      justification: "Decode QR codes with WebAssembly and copy the result to the clipboard.",
    })
    .catch((err) => {
      // Lost a race with another caller: the document exists, which is fine.
      if (!String(err?.message).includes("single offscreen")) throw err;
    })
    .finally(() => (creating = null));
  await creating;
}

async function offscreen(type, payload = {}) {
  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({ target: "offscreen", type, ...payload });
  if (!res) throw new Error(`offscreen: no reply to ${type}`);
  if (res.error) throw new Error(res.error);
  return res;
}

// ── In-page UI (toast / picker / area select) ───────────────────────────────

/**
 * Run window.__qrScan[method](arg) in the tab.
 * Returns { value } with the method's return value, or null if the page can't be scripted.
 */
async function ui(tabId, method, arg) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content/ui.js"] });
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (m, a) => window.__qrScan[m](a),
      args: [method, arg ?? null],
    });
    return { value: res?.result };
  } catch {
    return null; // chrome://, Web Store, PDF viewer…
  }
}

async function badge(tabId, ok) {
  const opts = tabId != null ? { tabId } : {};
  await chrome.action.setBadgeBackgroundColor({ ...opts, color: ok ? "#10b981" : "#ef4444" });
  await chrome.action.setBadgeText({ ...opts, text: ok ? "✓" : "✕" });
  setTimeout(() => chrome.action.setBadgeText({ ...opts, text: "" }), 2000);
}

/** Feedback without stealing focus: toast if possible, badge otherwise. */
async function notify(tabId, toast) {
  if (!(await ui(tabId, "toast", toast))) await badge(tabId, toast.ok);
}

// ── Core flows ──────────────────────────────────────────────────────────────

/** PNG (lossless) screenshot; waits out Chrome's 2-captures-per-second quota once. */
async function capture(windowId) {
  try {
    return await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
  } catch (err) {
    if (!String(err?.message).includes("MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND")) throw err;
    await new Promise((ok) => setTimeout(ok, 600));
    return chrome.tabs.captureVisibleTab(windowId, { format: "png" });
  }
}

async function copyAndNotify(tabId, text) {
  const { ok } = await offscreen("copy", { text });
  await notify(tabId, ok ? { ok: true, text } : { ok: false, message: "Couldn't write to the clipboard" });
}

/** 1 hit → copy. Several → outline them to pick from (or copy the first if we can't draw). */
async function deliver(tab, res) {
  if (res.hits.length === 1) return copyAndNotify(tab.id, res.hits[0].text);
  if (!(await ui(tab.id, "select", { ...res, shortcut: await shortcutLabel() }))) {
    return copyAndNotify(tab.id, res.hits[0].text);
  }
}

/** The key that opens/closes the overlay, as Chrome displays it ("⌥⇧Q"), or "". */
async function shortcutLabel() {
  const cmd = (await chrome.commands.getAll()).find((c) => c.name === "_execute_action");
  return cmd?.shortcut ?? "";
}

/** Whole visible page (last fallback of a right-click): 1 code → copy, several → pick, none → say so. */
async function scanVisible(tab) {
  const res = await offscreen("scan", { src: await capture(tab.windowId) });
  if (res.hits.length) return deliver(tab, res);
  await notify(tab.id, { ok: false, message: "No QR code on this page" });
}

async function scanRegion(tab, region, viewportWidth) {
  const res = await offscreen("scan", { src: await capture(tab.windowId), region, viewportWidth });
  if (res.hits.length) return deliver(tab, res);
  await notify(tab.id, { ok: false, message: "No QR code in that area" });
}

/** Right-clicked image: crop the screenshot to it; else fetch it; else scan everything. */
async function scanImage(tab, info) {
  if (info.frameId === 0) {
    const [found] = await chrome.scripting
      .executeScript({ target: { tabId: tab.id }, func: locateImage, args: [info.srcUrl] })
      .catch(() => []);
    if (found?.result) {
      const { rect, viewportWidth } = found.result;
      const res = await offscreen("scan", { src: await capture(tab.windowId), region: rect, viewportWidth });
      if (res.hits.length) return deliver(tab, res);
    }
  }
  const fetched = await offscreen("scan", { src: info.srcUrl }).catch(() => null);
  if (fetched?.hits.length) return copyAndNotify(tab.id, fetched.hits[0].text);
  return scanVisible(tab);
}

/** Injected: find the right-clicked <img>, bring it fully into view, return its rect. */
async function locateImage(srcUrl) {
  const img = [...document.images].find((el) => el.currentSrc === srcUrl || el.src === srcUrl);
  if (!img) return null;
  let r = img.getBoundingClientRect();
  if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) {
    img.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    r = img.getBoundingClientRect();
  }
  return { rect: { x: r.x, y: r.y, w: r.width, h: r.height }, viewportWidth: innerWidth };
}

/** Wrap a flow so any failure ends in visible feedback, never silence. */
const run = (flow) => async (tab, ...args) => {
  try {
    await flow(tab, ...args);
  } catch (err) {
    console.warn("[qr]", err);
    await notify(tab?.id, { ok: false, message: "Scan failed on this page" }).catch(() => badge(tab?.id, false));
  }
};

// ── Triggers ────────────────────────────────────────────────────────────────

/**
 * Toolbar icon / Alt+Shift+Q: scan the visible page, then show the overlay:
 * crosshair cursor + every code outlined. Pressing again closes it.
 */
async function startSelect(tab) {
  const open = await ui(tab.id, "close"); // null: page can't be scripted
  if (open?.value) return; // second press: the overlay was up and is now closed
  const res = await offscreen("scan", { src: await capture(tab.windowId) });
  if (!open) {
    // No overlay possible (chrome://, Web Store): copy the first code, badge says how it went.
    if (res.hits.length) return copyAndNotify(tab.id, res.hits[0].text);
    return badge(tab.id, false);
  }
  await ui(tab.id, "select", { ...res, shortcut: await shortcutLabel() });
}

chrome.action.onClicked.addListener(run(startSelect)); // toolbar + Alt+Shift+Q

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab) return;
  if (info.menuItemId === "scan-image") return run(scanImage)(tab, info);
  if (info.menuItemId === "scan-area") return run(startSelect)(tab);
});

// Messages from the in-page UI.
chrome.runtime.onMessage.addListener((msg, sender) => {
  const tab = sender.tab;
  if (!tab || msg?.target === "offscreen") return;
  if (msg.type === "region") run(scanRegion)(tab, msg.rect, msg.viewportWidth);
  else if (msg.type === "copy" && typeof msg.text === "string") run((t) => copyAndNotify(t.id, msg.text))(tab);
  else if (msg.type === "open" && /^https?:\/\//i.test(msg.url)) {
    chrome.tabs.create({ url: msg.url, index: tab.index + 1, openerTabId: tab.id });
  }
});

// ── Setup: menus + pre-warm the decoder so the first scan is fast ───────────

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "scan-image", title: "Scan QR code", contexts: ["image"] });
    chrome.contextMenus.create({
      id: "scan-area",
      title: "Scan QR code in area…",
      contexts: ["page", "frame", "link", "video", "selection"],
    });
  });
});

chrome.runtime.onStartup.addListener(() => ensureOffscreen().catch(() => {}));
ensureOffscreen().catch(() => {});
