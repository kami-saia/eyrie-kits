/*
 * Swipe-to-delete for list rows, Gmail style: drag a row right and it slides off its own
 * background, which shows a delete icon; past the threshold the icon lights up, release there
 * deletes. Released short, it springs back. Vertical scroll stays native (touch-action: pan-y).
 *
 *   const off = eyrie.Swipe.attach(container, {
 *     row: ".srow",                         // rows inside container (delegated, survives repaints)
 *     can(row) { return true; },           // false: this row doesn't swipe
 *     onDelete(row) { return promise|bool }, // false / rejected: the row slides back
 *     onHold(row) {},                      // optional long-press (no movement), e.g. rename
 *   });
 *
 * The first swipe wraps the row in a .sw-wrap next to a .sw-bg (the revealed layer) and the row
 * (.sw-fg) slides over it, so callers keep their markup. A deleted row's wrapper collapses; callers
 * repaint afterwards as usual. Colours come from the theme
 * tokens (--danger, --card, --text) so it follows the user's palette.
 */
(function () {
  "use strict";
  const E = window.eyrie;
  const P = E.pkg();
  P.style(`
  .sw-list, .sw-list .sw-fg { touch-action:pan-y; }
  .sw-wrap { position:relative; overflow:hidden; }
  .sw-bg { position:absolute; inset:0; display:flex; align-items:center; padding-left:22px; background:color-mix(in oklab, var(--danger) 18%, var(--card)); color:var(--muted); opacity:0; transition:background-color .15s, color .15s; }
  .sw-bg svg { width:22px; height:22px; transition:transform .15s; }
  .sw-bg.go { background:var(--danger); color:var(--text); }
  .sw-bg.go svg { transform:scale(1.15); }
  .sw-fg { position:relative; will-change:transform; }
  .sw-fg.back { transition:transform .22s cubic-bezier(.2,.8,.2,1); }
  .sw-fg.gone { transition:transform .2s ease-in; }
  .sw-wrap.out { transition:height .2s ease, opacity .2s; overflow:hidden; }
  `);
  const ICON_DEL = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 3h6l1 2h4v2H4V5h4zm-3 6h12l-1 12H7zm4 2v8h1.6v-8zm2.4 0v8H14v-8z"/></svg>';

  /** Put the row in a .sw-wrap over a .sw-bg, once; the row itself is what slides. */
  function prep(row) {
    const p = row.parentElement;
    if (p && p.classList.contains("sw-wrap")) return row;
    const w = document.createElement("div");
    w.className = "sw-wrap";
    const bg = document.createElement("div");
    bg.className = "sw-bg";
    bg.innerHTML = ICON_DEL;
    row.before(w);
    w.appendChild(bg);
    w.appendChild(row);
    row.classList.add("sw-fg");
    return row;
  }
  // The nearest opaque background, so the sliding row covers the icon layer.
  function bgOf(n) {
    for (; n && n.nodeType === 1; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor;
      if (c && c !== "transparent" && !/rgba\(.*,\s*0\)$/.test(c)) return c;
    }
    return "var(--panel)";
  }

  function attach(container, o) {
    let row = null, fg = null, bg = null, x0 = 0, y0 = 0, dx = 0, mode = null, hold = null, pid = null;
    const TH = () => Math.min(70, (row ? row.offsetWidth : 300) * 0.175);
    const reset = () => { clearTimeout(hold); hold = null; row = fg = bg = null; mode = null; pid = null; };
    const down = (e) => {
      if (e.button > 0 || row) return;
      const r = e.target.closest(o.row);
      if (!r || !container.contains(r) || (o.ignore && e.target.closest(o.ignore))) return;
      row = r; x0 = e.clientX; y0 = e.clientY; dx = 0; mode = null; pid = e.pointerId;
      if (o.onHold) hold = setTimeout(() => { hold = null; if (mode) return; mode = "held"; E.call("haptic", { kind: "long" }); o.onHold(row); }, 480);
    };
    const move = (e) => {
      if (!row || e.pointerId !== pid || mode === "held" || mode === "scroll") return;
      const ddx = e.clientX - x0, ddy = e.clientY - y0;
      if (!mode) {
        if (Math.hypot(ddx, ddy) < 8) return;
        clearTimeout(hold); hold = null;
        if (Math.abs(ddy) > Math.abs(ddx) || ddx < 0 || (o.can && !o.can(row))) { mode = "scroll"; return; }
        mode = "swipe";
        prep(row);
        fg = row; bg = row.parentElement.querySelector(":scope > .sw-bg");
        fg.classList.remove("back");
        // Opaque only while sliding, so the row's own :active / current looks stay theirs.
        fg.style.background = bgOf(fg);
        try { row.setPointerCapture(pid); } catch (_) {}
      }
      dx = Math.max(0, ddx);
      fg.style.transform = "translateX(" + dx + "px)";
      bg.style.opacity = String(Math.min(1, dx / 40));
      const go = dx >= TH();
      if (go !== bg.classList.contains("go")) { bg.classList.toggle("go", go); E.call("haptic", { kind: "tap" }); }
    };
    const back = (r, f, b) => {
      f.classList.add("back"); f.style.transform = "";
      b.classList.remove("go");
      setTimeout(() => { b.style.opacity = "0"; f.classList.remove("back"); f.style.background = ""; }, 220);
      void r;
    };
    const up = (e) => {
      if (!row || (e && e.pointerId !== pid)) return;
      const r = row, f = fg, b = bg, m = mode, far = m === "swipe" && dx >= TH();
      reset();
      if (m === "held") { swallow(); return; }
      if (m !== "swipe") return;
      swallow();
      if (!far || (e && e.type === "pointercancel")) { back(r, f, b); return; }
      f.classList.add("gone");
      f.style.transform = "translateX(" + r.offsetWidth + "px)";
      let res;
      try { res = o.onDelete(r); } catch (err) { res = false; }
      Promise.resolve(res).then((ok) => {
        if (ok === false) { f.classList.remove("gone"); back(r, f, b); return; }
        const w = r.parentElement;
        w.style.height = w.offsetHeight + "px";
        w.classList.add("out");
        requestAnimationFrame(() => { w.style.height = "0px"; w.style.opacity = "0"; });
      }, () => { f.classList.remove("gone"); back(r, f, b); });
    };
    // The click a swipe or hold ends in must not also pick the row.
    let eat = false;
    const swallow = () => { eat = true; setTimeout(() => { eat = false; }, 350); };
    const click = (e) => { if (eat) { eat = false; e.stopPropagation(); e.preventDefault(); } };
    const ctx = (e) => { if (e.target.closest(o.row)) e.preventDefault(); };
    const offs = [() => container.classList.remove("sw-list")];
    container.classList.add("sw-list");
    const on = (t, ty, f, opt) => { t.addEventListener(ty, f, opt); offs.push(() => t.removeEventListener(ty, f, opt)); };
    on(container, "pointerdown", down);
    on(container, "pointermove", move);
    on(container, "pointerup", up);
    on(container, "pointercancel", up);
    on(container, "click", click, true);
    on(container, "contextmenu", ctx);
    // Native scroll took the touch: no swipe.
    on(container, "scroll", () => { if (row && mode !== "swipe") { clearTimeout(hold); reset(); } }, true);
    return () => { for (const f of offs) f(); };
  }

  P.expose("Swipe", { attach, ICON_DEL });
})();
