// In-page UI, injected on demand (never on page load). Everything lives in a
// closed shadow root so page CSS can't touch it and page scripts can't read it.
(() => {
  if (window.__qrScan) return;

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; margin: 0; font: 500 13px/1.35 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; letter-spacing: 0; }
    .pill { background: #18181b; color: #fafafa; border-radius: 999px; box-shadow: 0 8px 28px rgba(0,0,0,.28), 0 0 0 1px rgba(255,255,255,.06); }

    .toast { position: fixed; left: 50%; bottom: 24px; display: flex; align-items: center; gap: 8px;
      max-width: min(560px, calc(100vw - 32px)); padding: 7px 14px 7px 8px; pointer-events: auto;
      opacity: 0; transform: translate(-50%, 6px); transition: opacity .14s ease, transform .14s ease; }
    .toast.show { opacity: 1; transform: translate(-50%, 0); }
    .toast.link { cursor: pointer; }
    .toast.link:hover .text { text-decoration: underline; text-underline-offset: 2px; }
    .dot { flex: none; width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center; background: #10b981; }
    .toast.err .dot { background: #ef4444; }
    .dot svg { width: 11px; height: 11px; stroke: #fff; stroke-width: 3; fill: none; stroke-linecap: round; stroke-linejoin: round; }
    .label { flex: none; color: #a1a1aa; }
    .text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    .layer { position: fixed; inset: 0; pointer-events: auto; }
    .hint { position: fixed; top: 16px; left: 50%; transform: translateX(-50%); padding: 6px 14px; white-space: nowrap; pointer-events: none; }
    .select { cursor: crosshair; background: rgba(0,0,0,.18); }
    .select.dragging { background: transparent; }
    .sel { position: fixed; border: 2px solid #10b981; border-radius: 4px; box-shadow: 0 0 0 100vmax rgba(0,0,0,.28); pointer-events: none; }
    .box { position: fixed; border: 2px solid #10b981; border-radius: 6px; background: rgba(16,185,129,.08); pointer-events: none; transition: background .1s ease, opacity .1s ease; }
    .box.hot { background: rgba(16,185,129,.28); box-shadow: 0 0 0 2px rgba(16,185,129,.35); }
    .select.dragging .box { opacity: .35; }
    .tag { position: absolute; left: 50%; top: calc(100% + 6px); transform: translateX(-50%); max-width: 280px; padding: 3px 9px; border-radius: 6px; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; background: #18181b; color: #fafafa; }
    .num { color: #10b981; }
  `;
  const CHECK = '<svg viewBox="0 0 12 12"><path d="M2.5 6.5l2.2 2.2L9.5 3.8"/></svg>';
  const CROSS = '<svg viewBox="0 0 12 12"><path d="M3.5 3.5l5 5M8.5 3.5l-5 5"/></svg>';

  let host, root, modal = null, toastEl = null, toastTimer = 0;

  function mount() {
    if (host?.isConnected) return;
    host = document.createElement("qr-scan-ui");
    host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;";
    root = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = CSS;
    root.append(style);
    document.documentElement.append(host);
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  const isWebUrl = (s) => /^https?:\/\/\S+$/i.test(s.trim());
  const short = (s) => (isWebUrl(s) ? s.trim().replace(/^https?:\/\/(www\.)?/i, "") : s.replace(/\s+/g, " "));
  const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => {});
  // Wait for n painted frames (so overlays are gone from the screenshot), but
  // never hang if rAF is throttled (e.g. headless); 2 frames take ~33 ms normally.
  const frames = (n = 2) => Promise.race([
    new Promise((ok) => (function f(i) { i ? requestAnimationFrame(() => f(i - 1)) : ok(); })(n)),
    new Promise((ok) => setTimeout(ok, 120)),
  ]);

  // ── The modal overlay; one at a time ────────────────────────────────────

  function closeModal() {
    if (!modal) return;
    modal.nodes.forEach((n) => n.remove());
    removeEventListener("keydown", modal.onKey, true);
    modal = null;
  }

  function openModal(kind, nodes, onKey) {
    closeModal();
    mount();
    const keyHandler = (e) => {
      if (e.key === "Escape") closeModal();
      else if (!onKey?.(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    modal = { kind, nodes, onKey: keyHandler };
    root.append(...nodes);
    addEventListener("keydown", keyHandler, true);
  }

  /** Remove every overlay and wait until the page is repainted without them. */
  async function clearForCapture() {
    closeModal();
    hideToast(true);
    await frames(2);
  }

  // ── Toast ───────────────────────────────────────────────────────────────

  function hideToast(now) {
    clearTimeout(toastTimer);
    const t = toastEl;
    toastEl = null;
    if (!t) return;
    if (now) return t.remove();
    t.classList.remove("show");
    setTimeout(() => t.remove(), 160);
  }

  function toast({ ok, text, message }) {
    hideToast(true);
    mount();
    const t = el("div", `pill toast${ok ? "" : " err"}`);
    const dot = el("span", "dot");
    dot.innerHTML = ok ? CHECK : CROSS; // static markup, no page data
    t.append(dot);
    if (ok) {
      t.append(el("span", "label", "Copied"), el("span", "text", short(text)));
      t.title = text;
      if (isWebUrl(text)) {
        t.classList.add("link");
        t.title = `${text}\nClick to open in a new tab`;
        t.addEventListener("click", () => { hideToast(); send({ type: "open", url: text.trim() }); });
      }
    } else {
      t.append(el("span", "text", message));
    }
    const arm = () => (toastTimer = setTimeout(() => hideToast(), ok ? 2600 : 2200));
    t.addEventListener("mouseenter", () => clearTimeout(toastTimer));
    t.addEventListener("mouseleave", arm);
    root.append(t);
    toastEl = t;
    requestAnimationFrame(() => t.classList.add("show"));
    arm();
  }

  // ── The overlay: crosshair + every detected code outlined ───────────────
  //   click inside an outline (or press 1–9 / Enter) → copy that code
  //   click elsewhere → scan a square around the click
  //   drag → scan that box

  function select({ width = innerWidth, hits = [], shortcut = "" } = {}) {
    const k = innerWidth / width; // screenshot px → CSS px
    const pad = 4;
    const layer = el("div", "layer select");
    const sel = el("div", "sel");
    sel.hidden = true;

    const targets = hits.map((hit, i) => {
      const r = {
        x: hit.box.x * k - pad,
        y: hit.box.y * k - pad,
        w: hit.box.w * k + pad * 2,
        h: hit.box.h * k + pad * 2,
      };
      const b = el("div", "box");
      Object.assign(b.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
      const tag = el("div", "tag");
      if (i < 9) tag.append(el("span", "num", `${i + 1}  `));
      tag.append(short(hit.text));
      b.append(tag);
      layer.append(b);
      return { text: hit.text, rect: r, el: b };
    });
    layer.append(sel);

    const at = (x, y) => targets.find(({ rect: r }) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
    const choose = (text) => { closeModal(); send({ type: "copy", text }); };
    let hot = null;
    const setHot = (t) => {
      if (t === hot) return;
      hot?.el.classList.remove("hot");
      t?.el.classList.add("hot");
      hot = t;
    };

    let start = null;
    const norm = (e) => {
      const x = Math.min(start.x, e.clientX), y = Math.min(start.y, e.clientY);
      return { x, y, w: Math.abs(e.clientX - start.x), h: Math.abs(e.clientY - start.y) };
    };
    layer.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      start = { x: e.clientX, y: e.clientY };
      layer.setPointerCapture(e.pointerId);
    });
    layer.addEventListener("pointermove", (e) => {
      if (!start) return setHot(at(e.clientX, e.clientY));
      const r = norm(e);
      if (r.w < 4 && r.h < 4) return;
      setHot(null);
      layer.classList.add("dragging");
      sel.hidden = false;
      Object.assign(sel.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
    });
    layer.addEventListener("pointerup", async (e) => {
      if (!start) return;
      let rect = norm(e);
      start = null;
      if (rect.w < 8 || rect.h < 8) {
        const t = at(e.clientX, e.clientY);
        if (t) return choose(t.text);
        // A click on empty space: scan a generous square around the pointer.
        const s = 320;
        rect = { x: e.clientX - s / 2, y: e.clientY - s / 2, w: s, h: s };
      }
      await clearForCapture();
      send({ type: "region", rect, viewportWidth: innerWidth });
    });

    const n = targets.length;
    const close = shortcut ? `${shortcut} or Esc to close` : "Esc to close";
    const hint =
      n === 0 ? `No QR code found · drag around one, or click it · ${close}`
      : n === 1 ? `1 QR code · click it or press Enter · or drag around another · ${close}`
      : `${n} QR codes · click one or press 1–${Math.min(9, n)} · or drag around another · ${close}`;

    openModal("select", [layer, el("div", "pill hint", hint)], (e) => {
      if (e.key === "Enter" && n === 1) { choose(targets[0].text); return true; }
      const i = Number(e.key);
      if (i >= 1 && i <= Math.min(9, n)) { choose(targets[i - 1].text); return true; }
      return false;
    });
  }

  /**
   * Second press: close the overlay if it is open (returns true). Otherwise make
   * sure no toast is in the way of the next screenshot (returns false).
   */
  async function close() {
    if (modal) {
      closeModal();
      return true;
    }
    if (toastEl) {
      hideToast(true);
      await frames(2);
    }
    return false;
  }

  window.__qrScan = { toast, select, close };
})();
