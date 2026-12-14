/*
 * Chat heads: floating bubbles, one per session, that live above every scene.
 *
 * Part of the chat feature package; they live in the shell's overlay layer (not the scene) so
 * they survive scene changes. Persisted in the `heads`
 * pref as [{key, title, x, y}]. Drag to move, drag to the bottom target to dismiss, tap to open
 * a mini chat for that session (history, streaming, input). New replies while collapsed light
 * a badge. Shaking a head while dragging it drops that session's subagents out as heads of their own. Agents can still place a `head` module in a scene; that one renders a bubble that
 * opens the same mini chat.
 *
 * Bubbles are the only chat surface. An open bubble is a window under the heads strip or full
 * screen (the expand button toggles). Tapping the open bubble's head, or back, minimises it into
 * the head; the panel's X dismisses the bubble entirely.
 * `menu()` opens the sessions menu (the top bar's tap): a row opens its bubble in window mode,
 * the row's bubble icon only spawns the head. The `chat` module is just a launcher that opens a
 * session here. All of this lives in the overlay layer, so chat is reachable whatever the scene
 * shows.
 */
(function () {
  "use strict";
  const E = window.eyrie;
  const P = E.pkg();
  // Shell motion helpers; an older shell without them just applies end states.
  const M = E.motion || { enter: () => Promise.resolve(), exit: (el, k, o) => { if (o && o.keep) el.hidden = true; else el.remove(); return Promise.resolve(); }, show: (el, on) => { el.hidden = !on; return Promise.resolve(); }, flip: (els, f) => Promise.resolve(f && f()), off: () => true };
  const MAX = 10, SIZE = 56, MINI = 44, EDGE = 2; // EDGE: closest the open head gets to the screen edge
  const TOP = 64, OUT = 6; // TOP: window offset below the top edge (status bar + reserved bars); OUT: open head sticks out of the pane corner
  const ROW_R = 10, ROW_Y = 120, GAP = 8, GAP_MINI = 6, DROP = 7; // strip: right to left; overflow piles left DROP px per head
  // Landscape window mode: the strip turns into a column down the left edge and the window takes
  // the rest, running up to just under the status bar. COL_X: column's left; COL_W: room it takes.
  const COL_X = 6, COL_W = COL_X + MINI + 6, COL_TOP = 8;
  // Wide screens (fold, tablet, desktop): the sessions menu docks as a sidebar on the left and
  // reserves its width, so the stage and every scene move over. Needs a shell with side reserves.
  const DOCK_W = 320, DOCK_MIN = 840;
  const css = `
  /* A fixed layer is its own stacking context, so it sits above the top bar (z 40) as a whole:
     heads and their pulse paint over the bar; panels and the menu start below it anyway. */
  #heads { position:fixed; inset:0; pointer-events:none; z-index:var(--z-heads, 41); }
  /* A dragged head rides over the sheets on its way to the X. */
  #heads:has(.hd.drag) { z-index:var(--z-drag, 51); }
  .hd { position:absolute; z-index:var(--z, 1); width:${SIZE}px; height:${SIZE}px; pointer-events:auto; touch-action:none; transition: transform .28s cubic-bezier(.2,.8,.2,1), opacity .2s, left .28s cubic-bezier(.2,.8,.2,1), top .28s cubic-bezier(.2,.8,.2,1); }
  /* Scale rides the same curve as left/top: a faster grow from the strip's 0 0 origin would
     swell the head past the right edge before it slides away. */
  /* Scale from the centre, always: the centre is then just left/top + SIZE/2, so between two
     spots it runs a straight line on the shared curve while the size grows or shrinks around it.
     place() offsets strip spots by the mini inset so the visual box still lands on the slot. */
  .hd { transform-origin:50% 50%; }
  .hd.strip { transform:scale(${MINI / SIZE}); }
  #heads.follow .hd.open { transition:transform .12s; }
  .hd.drag { transition:none; transform:scale(1.08); z-index:20; }
  /* The open head keeps one z (place() sets --z) under the scrim: #heads already sits over the
     top bar, and swapping it across the scrim on menu open/close popped it (two flickers). */
  .hd .bub { width:100%; height:100%; border-radius:50%; display:flex; align-items:center; justify-content:center; font-weight:700; font-size:22px; color:var(--on-accent); background:radial-gradient(circle at 40% 35%, var(--accent), var(--accent-deep)); box-shadow:0 6px 20px rgba(0,0,0,.6); user-select:none; }
  .hd .bub.img { background:var(--card) center/cover no-repeat; }
  .hd .badge { position:absolute; top:0; right:0; min-width:14px; height:14px; border-radius:7px; background:var(--warn, #FFB300); border:2px solid var(--bg); opacity:0; transform:scale(0); transition:opacity .16s, transform .22s cubic-bezier(.2,.8,.2,1); }
  .hd.unread .badge { opacity:1; transform:none; }
  /* Busy = heartbeat: a lub-dub squeeze of the bubble with a ring thrown off on each beat, then
     a rest. One cycle is ~55 bpm so it reads as calm, not alarm. Starts after the .28s slide so a
     head closing while busy doesn't pulse mid-move. */
  .hd.busy:not(.open) .bub { animation: hdBeat 1.1s cubic-bezier(.3,0,.3,1) .3s infinite; }
  /* The ring sits under the bubble (z -1 inside the head's own stacking context), like the
     overlay head, which adds its ring view before the bubble. */
  .hd::after { content:""; position:absolute; inset:0; z-index:-1; border-radius:50%; border:2px solid var(--accent); opacity:0; pointer-events:none; }
  .hd.busy:not(.open)::after { animation: hdRing 1.1s ease-out .3s infinite; }
  .hd.swap .bub { animation: hdSwap .34s cubic-bezier(.2,.8,.2,1); }
  @keyframes hdSwap { 0% { transform:scale(1); } 40% { transform:scale(.72); } 100% { transform:scale(1); } }
  @keyframes hdBeat { 0%, 100% { transform:scale(1); } 12% { transform:scale(1.09); } 22% { transform:scale(.98); } 32% { transform:scale(1.06); } 46% { transform:scale(1); } }
  @keyframes hdRing { 0% { transform:scale(1); opacity:0; } 10% { transform:scale(1.02); opacity:.7; } 30% { transform:scale(1.12); opacity:.35; } 34% { opacity:.5; } 60% { transform:scale(1.22); opacity:0; } 100% { transform:scale(1.22); opacity:0; } }
  .hd-trash { position:fixed; left:calc(50% + var(--reserve-left, 0px) / 2); bottom:calc(var(--reserve-bottom, 0px) + var(--ime, 0px) + 28px); width:56px; height:56px; margin-left:-28px; border-radius:50%; border:2px solid var(--muted); color:var(--muted); display:flex; opacity:0; transform:scale(.6); transition:opacity .16s, transform .22s cubic-bezier(.2,.8,.2,1), border-color .15s, color .15s; align-items:center; justify-content:center; font-size:22px; pointer-events:none; background:var(--scrim); box-shadow:0 6px 20px rgba(0,0,0,.5); z-index:calc(var(--z-drag, 51) + 1); }
  /* Solid: a see-through disc lets the chat under it read as drawn on top of the X. */
  .hd-trash.on { opacity:1; transform:none; }
  .hd-trash.hot { border-color:var(--danger); color:var(--danger); transform:scale(1.15); }
  .hd-stack { position:fixed; left:calc(var(--reserve-left, 0px) + 8px); right:8px; top:calc(var(--safe-top) + var(--reserve-top) + ${TOP}px); bottom:calc(var(--reserve-bottom, 0px) + var(--ime, 0px) + 8px); display:flex; flex-direction:column; gap:8px; pointer-events:none; }
  .hd-panel { position:relative; flex:1 1 0; min-width:0; min-height:0; pointer-events:auto; display:none; flex-direction:column; border-radius:18px; overflow:hidden; border:1px solid var(--line); background:var(--panel); box-shadow:0 14px 40px rgba(0,0,0,.65); transition:flex-grow .22s, flex-basis .22s, border-color .15s; }
  .hd-panel.on { display:flex; }
  .hd-panel .ph { display:flex; align-items:center; gap:8px; padding:10px 8px 10px 14px; border-bottom:1px solid var(--line); flex:none; }
  .hd-panel .ph .n { flex:1; min-width:0; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .hd-panel .ph button { width:34px; height:34px; border-radius:50%; color:var(--muted); font-size:18px; display:inline-flex; align-items:center; justify-content:center; }
  .hd-panel .pb { flex:1; min-height:0; display:flex; }
  .hd-panel .pb > .cv { flex:1; }
  .hd-panel.flip { position:fixed !important; margin:0; }
  .hd-panel.full { border-radius:0; border-width:0; border-color:transparent; box-shadow:none; }
  #heads.full .hd-stack { left:var(--reserve-left, 0px); right:0; top:calc(var(--safe-top) + var(--reserve-top)); bottom:calc(var(--reserve-bottom, 0px) + var(--ime, 0px)); gap:0; }
  #heads.split .hd-panel.act { border-color:color-mix(in srgb, var(--accent) 45%, transparent); }
  /* Floating over other apps (native overlay window): only the chat pane, edge to edge; the
     native heads stand in for the page's. */
  body.floating { --safe-top:0px; --safe-bottom:0px; --reserve-top:0px; --reserve-left:0px; --reserve-right:0px; --reserve-bottom:0px; background:transparent !important; }
  html.floating { background:transparent !important; }
  body.floating #stage, body.floating #topbar, body.floating #toplip, body.floating .hd, body.floating .hd-menu, body.floating .hd-scrim { display:none !important; }
  /* The window keeps its size under the keyboard (native feeds --ime every slide tick). */
  body.floating .hd-stack { left:0; right:0; top:0; bottom:var(--ime, 0px); }
  /* The window is the panel's size: a shadow would only show as a dim square in its corners. */
  body.floating .hd-panel { box-shadow:none; }
  .hd-panel.drop { border-color:var(--accent); box-shadow:0 0 0 2px var(--accent), 0 14px 40px rgba(0,0,0,.65); }
  @media (orientation: landscape) {
    #heads.split .hd-stack { flex-direction:row; }
  }
  #heads.full .hd:not(.open) { opacity:0; pointer-events:none; }
  .hd-panel.aside { visibility:hidden; pointer-events:none; }
  #heads.aside .hd:not(.open):not(.drag) { opacity:0; pointer-events:none; transform:scale(.6); transition:opacity .2s, transform .2s, left .28s, top .28s; }
  /* Room for the open head on the corner. Full screen clamps the head OUT + EDGE further in from
     the pane edge (plus the 1px border it drops), so the buttons shift by the same amount and
     keep their distance to it. */
  .hd-panel .ph { padding-right:${SIZE}px; transition:padding-right .34s cubic-bezier(.2,.8,.2,1); }
  #heads.full .hd-panel .ph { padding-right:${SIZE + OUT + EDGE + 1}px; }
  #heads.split .hd-stack { top:calc(var(--safe-top) + var(--reserve-top) + 22px); }
  #heads.col .hd-stack { left:calc(var(--reserve-left, 0px) + max(${COL_W}px, (100vw - var(--reserve-left, 0px)) / 2)); top:calc(var(--safe-top) + var(--reserve-top) + ${COL_TOP}px); }
  #heads.split .hd:not(.open):not(.drag) { opacity:0; pointer-events:none; transform:scale(.6); transition:opacity .2s, transform .2s, left .28s, top .28s; }
  /* The sheet is always solid and slides; only the scrim behind it fades. They are separate
     layers so the top bar's tab can hang between them: the scrim sits in the heads layer (z 41),
     the menu in the overlay above the attached tab (z 42). Hidden once slid out, or the sheet's
     shadow would peek in at the top. */
  .hd-scrim, .hd-menu { position:fixed; left:0; right:0; bottom:var(--ime, 0px); top:calc(var(--safe-top) + var(--reserve-top)); pointer-events:none; visibility:hidden; transition:opacity .22s, visibility 0s .32s; }
  /* One colour, faded by opacity only: a pull's release hands its inline opacity back to the
     class, and a colour fading the other way at the same time read as a dim flicker. */
  .hd-scrim { background:color-mix(in srgb, var(--scrim) 72%, transparent); opacity:0; z-index:30; }
  .hd-scrim.on { pointer-events:auto; visibility:visible; opacity:1; transition:opacity .22s; }
  .hd-menu { z-index:var(--z-menu, 43); overflow:hidden; }
  .hd-menu.on { visibility:visible; transition:none; }
  /* Rows declare it too: the WebView sometimes leaves rows the FLIP repaint moved on the stale
     inherited hidden from the close, though every ancestor computes visible (gap report 12-12). */
  .hd-menu.on .srow, .hd-menu.dock .srow { visibility:visible; }
  .hd-menu .sheet { pointer-events:auto; background:var(--panel); border-bottom:1px solid var(--line); max-height:78%; display:flex; flex-direction:column; border-radius:0 0 18px 18px; box-shadow:0 12px 30px rgba(0,0,0,.5); transform:translateY(-100%); transition:transform .32s cubic-bezier(.2,.8,.2,1); }
  .hd-menu.on .sheet { transform:none; }
  /* Its own layer while shown: re-layering mid-pull dropped a frame (the wallpaper flashed through). */
  /* Kept for good (not only while .on): dropping it the moment a close starts re-layered the
     sheet mid-slide. Docked, the sheet doesn't move. */
  .hd-menu:not(.dock) .sheet { will-change:transform; }
  .hd-menu .sheet > .sl { flex:1; }
  /* With no bar reserved the sheet runs up under the status bar too. */
  .hd-scrim.cover, .hd-menu.cover { top:0; }
  .hd-menu.cover .sheet { padding-top:var(--safe-top); }
  /* Pulling: the sheet first slides to the finger (.catch), then tracks it exactly. */
  /* Pulled: full strength, faded by opacity (composited) instead of repainting its colour. */
  .hd-scrim.pull { transition:none; }
  .hd-menu.pull .sheet { transition:none; }
  .hd-menu.pull.catch .sheet { transition:transform .16s cubic-bezier(.2,.8,.2,1); }
  /* Landscape: a drawer from the left, full height, the top bar's tab riding its right edge. */
  .hd-menu.side .sheet { position:absolute; left:0; top:0; bottom:0; width:min(86%, 380px); max-height:none; box-sizing:border-box; border-bottom:0; border-right:1px solid var(--line); border-radius:0 18px 18px 0; box-shadow:12px 0 30px rgba(0,0,0,.5); transform:translateX(-100%); }
  .hd-menu.side.on .sheet { transform:none; }
  /* Docked (wide screens): a permanent sidebar in the reserved left strip, no scrim, no pull. */
  .hd-menu.dock { top:0; right:auto; width:${DOCK_W}px; visibility:visible; }
  .hd-menu.dock .sheet { position:absolute; inset:0; width:auto; max-height:none; box-sizing:border-box; padding-top:var(--safe-top); border-bottom:0; border-right:1px solid var(--line); border-radius:0; box-shadow:none; transform:none !important; }
  .hd-scrim.dock { visibility:hidden !important; pointer-events:none !important; background:transparent !important; }
  .hd-strip { position:fixed; left:var(--reserve-left, 0px); right:0; top:calc(var(--safe-top) + var(--reserve-top) + 8px); height:${SIZE + 8}px; display:none; pointer-events:none; }
  `;

  function initial(t) { const m = String(t || "?").replace(/^[#@]/, "").match(/[A-Za-z0-9]/); return m ? m[0].toUpperCase() : "\u2022"; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  const heads = new Map();   // key -> {key, title, x, y, el, unread, busy}
  let layer, trash, stack, menuEl, scrim, list = null, full = false, started = false, saveT = null;
  // Two pane slots, in screen order (top/left first). slots[0] is always filled before slots[1];
  // a filled slots[1] means split mode. `act` is the pane last touched: it gets the keyboard
  // space and is the one a head tap replaces while split.
  const slots = [];
  let act = null;
  const slotOf = (key) => (key && slots.find(s => s.key === key)) || null;
  const anyOpen = () => !!(slots[0] && slots[0].key);
  const isSplit = () => !!(slots[1] && slots[1].key);
  const other = (s) => slots[0] === s ? slots[1] : slots[0];
  // Aside: another module (the file viewer) borrows the screen next to the chat. "split" puts an
  // empty pane in the stack where a second chat would go (same layout as a two-chat split); the module lays its own element over that pane. "full" covers everything.
  // Either way the parked heads and the top bar's lip get out of the way.
  let side = null; // { mode, slot, lost }
  const splitL = () => isSplit() || !!(side && side.mode === "split");
  // Out-pointing arrows grow to full screen, in-pointing ones shrink back to the window.
  const ICON_EXPAND = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/></svg>';
  const ICON_COLLAPSE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 11h-6V5M13 11l7-7M5 13h6v6M11 13l-7 7"/></svg>';
  const EASE = "cubic-bezier(.2,.8,.2,1)", DUR = 340;

  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(saveNow, 250);
  }
  function saveNow() {
    clearTimeout(saveT);
    saveT = null;
    // A transient head (the assistant's chat, see overlay.open) is shown but never saved.
    const v = Array.from(heads.values()).filter(h => !h.transient).map(h => Object.assign({ key: h.key, title: h.title, x: Math.round(h.x), y: Math.round(h.y), side: h.side, row: h.row, frame: h.frame, unread: !!h.unread, busy: !!h.busy }));
    E.call("prefSet", { key: "heads", value: v });
  }

  // Top edge of the free area: the status bar plus whatever bars are reserved (the top bar).
  function cssPx(n) { return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(n)) || 0; }
  function safeTop() { return cssPx("--safe-top") + cssPx("--reserve-top"); }
  // The page keeps its size under the keyboard; the free height ends at its top edge.
  function imePx() { return cssPx("--ime"); }
  // Left edge of the free area: whatever is reserved on the left (the docked menu).
  function L() { return cssPx("--reserve-left"); }
  // Viewport aspect, like the CSS media query (screen.orientation lies on some WebViews). The
  // keyboard only shortens the viewport, which never turns portrait into landscape.
  function wide() { return innerWidth > innerHeight; }
  // Column layout: landscape, one chat in a window (kept while it shrinks away on close).
  const colMode = () => wide() && !layer.classList.contains("full") && !splitL() && (anyOpen() || !!closing);
  function syncCol() { layer.classList.toggle("col", colMode()); }
  // Landscape window: the right half of the free area, like the overlay window; the page stays
  // usable on the left. Never narrower than the heads column leaves (same as the CSS max()).
  function colLeft() { const l0 = L(); return l0 + Math.max(COL_W, (innerWidth - l0) / 2); }

  // Heads float free wherever they were dropped. Only while a chat is open do the others line up
  // in a strip above it, right to left, rank 0 rightmost (h.row); on collapse they all go back to
  // their own spots. The chat that was just minimized or replaced takes the rightmost rank, and a
  // minimized one gets a fresh spot at the top right instead of its old one. If the strip runs out
  // of room the rest pile under its last slot, each sticking out a few px further left.
  function renumber() {
    Array.from(heads.values()).filter(h => h.row != null).sort((a, b) => a.row - b.row).forEach((h, i) => { h.row = i; });
  }
  function toFront(h) { h.row = -1; renumber(); }
  // Raise a free head above the others: ranks 1..n by last touch.
  function lift(h) {
    const o = Array.from(heads.values()).filter(x => x !== h).sort((a, b) => (a.lift || 0) - (b.lift || 0));
    o.push(h);
    o.forEach((x, i) => { x.lift = i + 1; });
    // Renumbering shifts every free head, not just this one: re-apply all their --z, or the others
    // keep a stale (possibly equal or higher) value and a dropped head can land underneath.
    if (anyOpen()) return;
    for (const x of o) if (!slotOf(x.key)) x.el.style.setProperty("--z", Math.min(x.lift, 8));
  }
  function edgeX(side) { return side === "l" ? L() + 6 : innerWidth - SIZE - 6; }
  function toBack(h) { h.row = 1e6; renumber(); }
  function pileOrder() {
    const all = Array.from(heads.values()).filter(h => !slotOf(h.key));
    const pile = all.filter(h => h.row != null).sort((a, b) => a.row - b.row);
    return pile.concat(all.filter(h => h.row == null).reverse());
  }
  // Strip spots, right to left (landscape window: top to bottom down the left edge). Spots under
  // the top bar's lip are skipped so it stays clear. Overflow piles past the last spot by dx/dy,
  // squeezed into the slack before the screen edge (`room`, at least one drop so a pile always shows): more heads, tighter pile.
  function rowGeom() {
    const mini = anyOpen(), size = mini ? MINI : SIZE, gap = mini ? GAP_MINI : GAP, step = size + gap;
    const lip = E.topbar && E.topbar.lipBox ? E.topbar.lipBox() : null;
    const hit = (x, y) => lip && y < lip.bottom + gap && y + size > lip.top - gap && x < lip.right + gap && x + size > lip.left - gap;
    const spots = [];
    if (layer.classList.contains("col")) {
      const cx = L() + COL_X;
      for (let y = safeTop() + COL_TOP; y + size <= innerHeight - 8; y += step) {
        if (hit(cx, y)) { y = lip.bottom + gap - step; continue; }
        spots.push({ x: cx, y });
      }
      if (!spots.length) spots.push({ x: cx, y: safeTop() + COL_TOP });
      const end = spots[spots.length - 1].y + size;
      return { size, spots, dx: 0, dy: DROP - 1, room: Math.max(0, Math.min(innerHeight - end, Math.max(DROP - 1, innerHeight - 8 - end))) };
    }
    const y = safeTop() + (mini ? 8 : ROW_Y);
    for (let x = innerWidth - ROW_R - size, x0 = L() + 8; x >= x0; x -= step) {
      if (hit(x, y)) {
        // Mirror the space the grid left on the lip's right side, so the lip sits centred in its gap.
        const prev = spots[spots.length - 1], side = prev ? Math.max(gap, prev.x - lip.right) : gap;
        x = lip.left - side - size + step; continue;
      }
      spots.push({ x, y });
    }
    if (!spots.length) spots.push({ x: innerWidth - ROW_R - size, y });
    // The pile stops a gap short of the lip's right edge when the lip sits left of the last spot, else the screen edge.
    const last = spots[spots.length - 1].x, wall = lip && !lip.side && lip.right <= last && y < lip.bottom && y + size > lip.top;
    const lo = wall ? lip.right + gap : L(), pad = wall ? 0 : ROW_R;
    return { size, spots, dx: -(mini ? DROP - 1 : DROP), dy: 0, room: Math.max(0, Math.min(last - lo, Math.max(mini ? DROP - 1 : DROP, last - lo - pad))) };
  }
  function slotXY(i) {
    const g = rowGeom(), cap = g.spots.length, k = Math.min(i, cap - 1), n = Math.max(0, i - (cap - 1));
    const over = Math.max(0, pileOrder().length - cap), drop = Math.abs(g.dx || g.dy), f = n ? Math.min(1, g.room / (over * drop)) : 1;
    return { x: g.spots[k].x + n * g.dx * f, y: g.spots[k].y + n * g.dy * f };
  }
  // The top bar follows the chat's size (its lip hides while a chat is full screen).
  function syncBar() { if (E.topbar) E.topbar.refresh(); }
  // First free spot down an edge (default: the right one from the top, where a minimized chat
  // lands). `at` = {x, y} picks the edge nearest x and starts the search at y.
  function freeSpot(h, at) {
    const x = at && at.x + SIZE / 2 < (L() + innerWidth) / 2 ? L() + 6 : innerWidth - SIZE - 6;
    const y0 = at ? Math.max(safeTop() + ROW_Y, at.y) : safeTop() + ROW_Y;
    for (let y = y0; y < innerHeight - SIZE; y += SIZE + GAP) {
      // An open chat's head still owns its resting spot (it goes back there): not free.
      const hit = Array.from(heads.values()).some(o => o !== h && o.x != null && Math.abs(o.x - x) < SIZE && Math.abs(o.y - y) < SIZE);
      if (!hit) return { x, y };
    }
    return { x, y: y0 };
  }
  // The side goes with the spot: place() puts a sided head back on its edge.
  function park(h) { const p = freeSpot(h); h.x = p.x; h.y = p.y; h.side = p.x + SIZE / 2 < (L() + innerWidth) / 2 ? "l" : "r"; toFront(h); }

  // Pane box from constants (not rects): setFull animates the stack, and the head must go
  // straight to where the corner ends up.
  function paneBox(s) {
    const col = layer.classList.contains("col");
    const l0 = L(), st = full ? { l: l0, t: safeTop(), w: innerWidth - l0 } : col ? { l: colLeft(), t: safeTop() + COL_TOP, w: innerWidth - colLeft() - 8 } : { l: l0 + 8, t: safeTop() + (splitL() ? 22 : TOP), w: innerWidth - l0 - 16 };
    if (!isSplit()) {
      const h = heads.get(s.key);
      if (!full && !splitL() && h && h.frame) { const r = s.el.getBoundingClientRect(); return { top: r.top, right: r.right }; }
      return { top: st.t, right: st.l + st.w };
    }
    return { top: st.t + s.el.offsetTop, right: st.l + s.el.offsetLeft + s.el.offsetWidth };
  }
  function place(h) {
    const s = slotOf(h.key);
    const drag = h.el.classList.contains("drag");
    // Full screen hides the parked heads: they fade out in place rather than lining up first.
    // Keyed on the layer, not `full`: that flag outlives close() as the next open's size.
    if (layer.classList.contains("full") && !s && !drag) return;
    h.el.classList.toggle("strip", !s && anyOpen() && !drag);
    if (s && !drag) {
      // Open chat: the head sits on its pane's top right corner, sticking out a little, the same
      // way in a window and full screen (clamped to the screen there).
      const b = paneBox(s);
      h.el.style.setProperty("--z", 19);
      h.el.style.left = Math.round(Math.min(innerWidth - EDGE - SIZE, b.right - SIZE + OUT)) + "px";
      h.el.style.top = Math.round(Math.max(safeTop() + EDGE, b.top - OUT)) + "px";
      return;
    }
    if (!drag && anyOpen()) {
      const o = pileOrder(), i = Math.max(0, o.indexOf(h)), p = slotXY(i), inset = (SIZE - MINI) / 2;
      // Each one under the last, all the way down the pile (under drag's 20): a tie lets DOM order put a later head on top.
      h.el.style.setProperty("--z", 18 - Math.min(i, 17));
      h.el.style.left = Math.round(p.x - inset) + "px";
      h.el.style.top = Math.round(p.y - inset) + "px";
      return;
    }
    // Free heads stack by last touch, so the one just dropped stays on top of any it overlaps.
    h.el.style.setProperty("--z", Math.min(h.lift || 1, 8));
    // A head snapped to an edge stays on that edge across a rotation (not at the old x).
    if (!drag && h.side) h.x = edgeX(h.side);
    // Before layout (boot, backgrounded) the viewport can read 0x0; clamping then pins the head
    // to 0,0 and the next save persists it. Leave the coords alone until there is a real size.
    if (window.innerWidth > SIZE && window.innerHeight > SIZE) {
      h.x = clamp(h.x, L(), window.innerWidth - SIZE);
      h.y = clamp(h.y, safeTop(), window.innerHeight - SIZE);
    }
    h.el.style.left = h.x + "px";
    h.el.style.top = h.y + "px";
  }
  let followUntil = 0;
  function follow() {
    const was = followUntil > performance.now();
    followUntil = performance.now() + 300;
    if (was) return;
    layer.classList.add("follow");
    const tick = () => {
      placeNow();
      if (performance.now() < followUntil) requestAnimationFrame(tick);
      else layer.classList.remove("follow");
    };
    tick();
  }
  // Pane rects only settle after layout; re-place on the next frame too.
  function placeAll() {
    placeNow();
    requestAnimationFrame(placeNow);
  }
  // Session-local floating geometry; split/full layouts retain their own sizing.
  function applyFrames() {
    // Lazy: reading --ime right after a tick wrote it forces a style recalc, every frame.
    let H = null;
    for (const s of slots) {
      const h = heads.get(s.key), f = h && h.frame;
      if (!full && !splitL() && f) {
        if (H == null) H = innerHeight - imePx();
        const height = Math.max(120, Math.min(H - safeTop() - 8, innerHeight * f.height));
        const top = clamp(innerHeight * f.top, safeTop(), Math.max(safeTop(), H - height - 8));
        Object.assign(s.el.style, { position: "fixed", left: (colMode() ? colLeft() : L() + 8) + "px", right: "8px", top: top + "px", height: height + "px", flex: "none" });
      } else if (s.el.style.position) {
        for (const k of ["position", "left", "right", "top", "height", "flex"]) s.el.style[k] = "";
      }
    }
  }
  function setFrame(key, frame) {
    const h = heads.get(key);
    if (!h) return false;
    if (!frame) h.frame = null;
    else {
      if (!Number.isFinite(frame.height) || !Number.isFinite(frame.top)) return false;
      h.frame = { height: clamp(frame.height, .15, .9), top: clamp(frame.top, 0, 1) };
    }
    applyFrames(); placeAll(); save(); return true;
  }
  function placeNow() {
    syncCol();
    applyFrames();
    for (const h of heads.values()) {
      const was = h.el.classList.contains("open");
      paint(h);
      // A head that just opened or closed bounces while it slides to its new strip spot.
      if (was !== h.el.classList.contains("open") && anyOpen()) {
        h.el.classList.remove("swap"); void h.el.offsetWidth; h.el.classList.add("swap");
      }
      place(h);
    }
  }

  function paint(h) {
    E.Who.avatar(h.el.querySelector(".bub"), h.key, h.title);
    h.el.classList.toggle("unread", !!h.unread && !slotOf(h.key));
    h.el.classList.toggle("open", !!slotOf(h.key));
    h.el.classList.toggle("busy", !!h.busy);
    h.el.title = h.title;
  }

  function build() {
    P.style(css);
    layer = document.createElement("div");
    layer.id = "heads";
    P.node(layer);
    trash = document.createElement("div");
    trash.className = "hd-trash";
    trash.textContent = "\u2715";
    // Its own top-level layer: a drag can end over the file sheet (z 50), so the X sits above it.
    P.node(trash);
    stack = document.createElement("div");
    stack.className = "hd-stack";
    layer.appendChild(stack);
    // While a pane resizes (focus, split), open heads ride its corner frame by frame instead of
    // easing to the end spot after the fact.
    stack.addEventListener("transitionrun", (e) => { if (e.target.classList.contains("hd-panel") && e.propertyName.startsWith("flex")) follow(); });
    stack.addEventListener("transitionend", (e) => { if (e.target.classList.contains("hd-panel") && e.propertyName.startsWith("flex")) placeAll(); });
    for (let i = 0; i < 2; i++) slots.push(makePane());
    act = slots[0];
    // Touching or typing in a pane makes it the active one.
    stack.addEventListener("pointerdown", (e) => { const s = slots.find(x => x.el.contains(e.target)); if (s) setActive(s); }, true);
    stack.addEventListener("focusin", (e) => {
      const s = slots.find(x => x.el.contains(e.target));
      if (s) setActive(s);
    });
    scrim = document.createElement("div");
    scrim.className = "hd-scrim";
    layer.appendChild(scrim);
    scrim.addEventListener("click", () => menu(false));
    menuEl = document.createElement("div");
    menuEl.className = "hd-menu";
    menuEl.innerHTML = '<div class="sheet"></div>';
    P.node(menuEl);
    const sheet = menuEl.querySelector(".sheet");
    // The top bar's lip hangs from the sheet's bottom edge, which moves as the list loads.
    if (window.ResizeObserver) {
      // Mid-pull the sheet's spot is cached: a resize (the list loading) refreshes it here and
      // re-places the sheet before the frame paints. The offset is in px from the old height, so
      // left alone a sheet that grew would hang its new length below the finger (the list
      // flashing full height until the next move).
      const ro = new ResizeObserver(() => {
        if (pulling) {
          const r = menuEl.getBoundingClientRect();
          pulling.h = Math.max(1, pulling.side ? sheet.offsetWidth : sheet.offsetHeight);
          pulling.edge = (pulling.side ? r.left : r.top) + pulling.h;
          if (pullDy != null) pullStep(pullDy);
        }
        if (E.topbar && E.topbar.follow) E.topbar.follow();
      });
      ro.observe(sheet);
      P.onStop(() => ro.disconnect());
    }
    list = new E.SessionList(sheet, {
      current: () => act && act.key,
      onCloseAll: () => { menu(false); for (const k of Array.from(heads.keys())) remove(k); },
      anyOpen: () => heads.size > 0,
      onSettings: (native) => {
        if (!docked) menu(false);
        const s = !native && E.service && E.service("settings");
        if (s && s.open) s.open(); else E.call("openSettings");
      },
      onPick: (key, title) => { const t = fwd; menu(false); add(key, title); open(key, { full: false }); if (t != null) forwardTo(key, t); },
      // The row's dot is a checkbox: toggles this session's bubble, list stays open.
      onPop: (key, title) => { E.call("haptic", { kind: "tap" }); if (heads.has(key)) { remove(key); return false; } add(key, title); return true; },
      popped: (key) => heads.has(key),
      onDeleted: (key) => { if (heads.has(key)) remove(key); },
      onRenamed: (key, title) => retitle(key, title),
    });
    P.setOverlayBack(back);
    // A rotation also re-fits the shut menu now, so the next pull starts from the new edge.
    P.listen(window, "resize", () => { rescale(); syncDock(); if (!docked) fitMenu(); placeAll(); });
    // The keyboard no longer resizes the page: framed panes re-fit above it from --ime, and the
    // stack's bottom edge moves with it. A split's lower pane moves its top with that edge, so the
    // open heads ride the slide frame by frame and settle on the final pass.
    // A lone unframed pane keeps its top: nothing to ride, no per-frame loop.
    P.on("insets", (p) => {
      if (!started) return;
      if (!isSplit() && !slots.some(s => { const h = heads.get(s.key); return h && h.frame; })) { applyFrames(); return; }
      if (p && p.moving) { follow(); return; }
      followUntil = 0;
      placeAll();
    });
  }

  function makePane() {
    const el = document.createElement("div");
    el.className = "hd-panel";
    el.innerHTML = '<div class="ph"><span class="n"></span><button class="mx" aria-label="Open full screen"></button><button class="cl" aria-label="Close">\u2715</button></div><div class="pb"></div>';    stack.appendChild(el);
    const s = { el, key: null, view: null };
    el.querySelector(".cl").addEventListener("click", () => {
      if (!floating) { dismiss(s); return; }
      // Same as dismiss(): the next most recent chat takes over the window; none left, it shrinks away.
      const key = s.key, next = recent(key);
      if (next) { open(next.key, { full: false }); remove(key); E.call("overlayClose", { removed: key, next: next.key }); return; }
      unfloat(false);
      E.call("overlayClose", { removed: key });
    });
    el.querySelector(".mx").innerHTML = ICON_EXPAND;
    // Full screen is single-chat: from a split it keeps this pane and drops the other.
    el.querySelector(".mx").addEventListener("click", () => { if (floating) { E.call("overlayExpand"); return; } if (isSplit()) { closePane(other(s)); setFull(true); } else setFull(!full); });
    return s;
  }


  function setActive(s) {
    // Every tap in the active pane lands here: nothing to move when it is already active.
    if (s && act === s && s.el.classList.contains("act")) return;
    act = s;
    for (const x of slots) x.el.classList.toggle("act", x === s);
  }
  // The drag's X: "show" (fresh, not hot), "on", "hot", "off".
  function trashState(s) {
    if (s === "off") trash.classList.remove("on", "hot");
    else { trash.classList.add("on"); trash.classList.toggle("hot", s === "hot"); }
  }

  // A rotation keeps free heads where they were relative to the screen: the edge they hug, and
  // the same fraction of the height. Heads saved before `side` existed get it from the old width.
  let vw = innerWidth, vh = innerHeight;
  function rescale() {
    const w = innerWidth, h0 = innerHeight;
    if (w <= SIZE || h0 <= SIZE) return;
    // A keyboard only shortens the height: nothing moves, nothing to save.
    if (vw > SIZE && vh > SIZE && w !== vw) {
      for (const h of heads.values()) {
        if (h.x == null || h.el.classList.contains("drag")) continue;
        if (!h.side) h.side = h.x + SIZE / 2 < vw / 2 ? "l" : "r";
        h.y = safeTop() + (h.y - safeTop()) * (h0 - safeTop() - SIZE) / Math.max(1, vh - safeTop() - SIZE);
      }
      save();
    }
    vw = w; vh = h0;
  }

  function makeHead(spec) {
    if (heads.has(spec.key)) return heads.get(spec.key);
    const el = document.createElement("div");
    el.className = "hd";
    el.setAttribute("data-key", spec.key);
    el.innerHTML = '<div class="bub"></div><div class="badge"></div>';
    layer.insertBefore(el, stack);
    el.addEventListener("animationend", (e) => { if (e.animationName === "hdSwap") el.classList.remove("swap"); });
    const h = { key: spec.key, title: spec.title || E.Who.name(spec.key), x: spec.x, y: spec.y, side: spec.side === "l" || spec.side === "r" ? spec.side : null, row: Number.isInteger(spec.row) ? spec.row : spec.row === null ? null : 1e6, el, unread: false, busy: false, frame: spec.frame && Number.isFinite(spec.frame.height) && Number.isFinite(spec.frame.top) ? { height: clamp(spec.frame.height, .15, .9), top: clamp(spec.frame.top, 0, 1) } : null };
    // 0,0 is never a real resting spot (snap leaves x=6); it is the old zero-viewport clamp.
    if (h.x === 0 && h.y === 0) h.x = h.y = null;
    const fresh = h.x == null;
    heads.set(h.key, h);
    if (untitled(h.key, h.title)) titleOf(h.key);
    if (fresh) { const p = freeSpot(h, spec.from && { x: spec.from.x, y: spec.from.y + SIZE + GAP }); h.x = p.x; h.y = p.y; }
    renumber();
    place(h); paint(h);
    if (spec.from) fall(el, spec.from, spec.delay || 0);
    else if (!restoring) M.enter(el.querySelector(".bub"), "pop");
    attachDrag(h);
    return h;
  }

  // A head tossed out of another: from the parent's spot it arcs up and drops onto its own on a
  // gravity parabola (x linear, y quadratic), then squashes on landing. Animates the bubble
  // inside, so the head's own placement (and strip scale) is untouched.
  function fall(el, from, delay) {
    if (!M.run || M.off()) return;
    const r = el.getBoundingClientRect();
    const dx = from.x + SIZE / 2 - (r.left + r.width / 2), dy = from.y + SIZE / 2 - (r.top + r.height / 2);
    const hop = 50 + Math.random() * 40, n = 12, kf = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      kf.push({ offset: t * 0.8, opacity: Math.min(1, t * 4), transform: `translate(${(dx * (1 - t)).toFixed(1)}px,${(dy * (1 - t) - hop * 4 * t * (1 - t)).toFixed(1)}px) scale(${(0.5 + 0.5 * Math.min(1, t * 2)).toFixed(2)})` });
    }
    kf.push({ offset: 0.9, transform: "translateY(4px) scale(1.08,.88)" }, { offset: 1, transform: "none" });
    M.run(el.querySelector(".bub"), kf, { duration: 700, easing: "linear", delay, fill: "backwards" });
  }

  // Shaken loose: the session's subagents drop out of its head, as many as there is room for
  // (never at the cost of another head). Not a hidden agent's: those (an inner-voice reviewer,
  // say) stay as out of sight here as in the picker. `@gw/agent:id:…` -> `@gw/id`.
  const agentOf = (key) => { const m = /^(@[^/]+\/)?agent:([^:]+):/.exec(String(key || "")); return m ? (m[1] || "") + m[2] : ""; };
  async function spill(h) {
    let rows;
    try { rows = (await E.rpc("sessions", { subagents: true, limit: 100 })).sessions || []; } catch (_) { return; }
    if (!heads.has(h.key)) return;
    const kids = rows.filter(r => r.parent === h.key && !E.Who.hidden(agentOf(r.key)) && !heads.has(r.key)).slice(0, Math.max(0, MAX - heads.size));
    if (!kids.length) return;
    E.call("haptic", { kind: "long" });
    const from = { x: parseFloat(h.el.style.left) || h.x, y: parseFloat(h.el.style.top) || h.y };
    kids.forEach((r, i) => {
      toFront(makeHead({ key: r.key, title: r.title || E.Who.name(r.key), from, delay: i * 90 }));
    });
    placeAll();
    save();
  }

  function attachDrag(h) {
    const shake = new E.Shake(() => spill(h));
    let sx = 0, sy = 0, ox = 0, oy = 0, moved = false, down = false, hot = false, free = null, drop = null, paneDrag = null;
    const markDrop = (t) => { if (t === drop) return; drop = t; for (const x of slots) x.el.classList.toggle("drop", x === t); if (t) E.call("haptic", { kind: "tap" }); };
    const el = h.el;
    el.addEventListener("pointerdown", (e) => {
      down = true; moved = false; hot = false; sx = e.clientX; sy = e.clientY; ox = h.x; oy = h.y; free = null;
      lift(h);
      shake.reset();
      const pane = slotOf(h.key);
      paneDrag = pane && h.frame && !full && !splitL() ? { top: pane.el.getBoundingClientRect().top } : null;
      // Parked in the pile: h.x/h.y hold the free spot (if any), so a drag from them made the
      // head jump there. Drag from where it actually sits; with a panel open keep the free spot.
      if (anyOpen()) {
        // Box coords, not the rect: a mini strip head's rect is inset by its scale.
        free = { x: h.x, y: h.y }; ox = parseFloat(el.style.left) || 0; oy = parseFloat(el.style.top) || 0;
      }
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (!down) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 8) return;
      if (paneDrag) {
        moved = true;
        const height = Math.min(innerHeight - safeTop() - 8, Math.max(120, innerHeight * h.frame.height));
        h.frame.top = clamp(paneDrag.top + dy, safeTop(), Math.max(safeTop(), innerHeight - height - 8)) / innerHeight;
        placeAll();
        return;
      }
      if (!moved) {
        moved = true; el.classList.add("drag"); trashState("show");
        // Pulled off the pile: the rest close up behind it.
      }
      h.x = ox + dx; h.y = oy + dy; place(h);
      shake.move(e.clientX, e.timeStamp);
      const was = hot;
      hot = overTrash(e);
      if (hot !== was) trashState(hot ? "hot" : "on");
      if (hot && !was) E.call("haptic", { kind: "tap" });
      markDrop(!hot && !full && !slotOf(h.key) ? paneAt(e.clientX, e.clientY) : null);
    });
    // Decide on the hot state from the last move: once the trash is hidden its rect is 0x0, so
    // hit-testing after hiding it never matches (that was the "drop on X does nothing" bug).
    // A pointercancel (system edge gesture can steal the touch) ends the drag the same way.
    const end = (tap) => {
      if (!down) return;
      down = false;
      if (paneDrag) {
        paneDrag = null; free = null;
        if (!moved) { if (tap) toggle(h.key); }
        else { placeAll(); save(); }
        return;
      }
      el.classList.remove("drag");
      if (moved) trashState("off");
      if (free) { h.x = free.x; h.y = free.y; free = null; }
      const target = drop; markDrop(null);
      if (!moved) { if (tap) toggle(h.key); return; }
      if (hot) { remove(h.key); E.call("haptic", { kind: "long" }); return; }
      if (target && tap) { place(h); openSecond(h.key, target); return; }
      if (anyOpen()) { place(h); return; }
      // Snap to the nearest side, like every other chat-head UI.
      h.side = h.x + SIZE / 2 < (L() + window.innerWidth) / 2 ? "l" : "r";
      h.x = edgeX(h.side);
      place(h);
      save();
    };
    el.addEventListener("pointerup", () => end(true));
    el.addEventListener("pointercancel", () => end(false));
    el.addEventListener("lostpointercapture", () => end(false)); // removed mid-drag: no up/cancel
  }

  function paneAt(x, y) {
    for (const s of slots) {
      if (!s.key) continue;
      const r = s.el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return s;
    }
    return null;
  }

  function overTrash(e) {
    if (!trash.classList.contains("on")) return false;
    const r = trash.getBoundingClientRect();
    return Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) < 60;
  }

  // Open/close grow the panel out of (and back into) its head, Messenger style. The origin is
  // the head's parked spot in the strip, so the panel visibly comes from the bubble you tapped.
  let closing = null;
  function originOf(h, panel, at) {
    const c = at || h.el.getBoundingClientRect();
    const r = panel.getBoundingClientRect();
    const x = c.left + c.width / 2, y = c.top + c.height / 2;
    return { x, y, css: (x - r.left) + "px " + (y - r.top) + "px" };
  }
  const POP_MS = 340, POP_EASE = "cubic-bezier(.18,.9,.3,1.12)", POP_FROM = .12;
  function pop(h, on, panel, done, at) {
    if (document.hidden || !panel.animate || !h) { if (done) done(); return null; }
    const o = originOf(h, panel, at);
    panel.style.transformOrigin = o.css;
    const shut = { transform: `scale(${POP_FROM})`, opacity: 0, borderRadius: "40px" };
    const shown = { transform: "none", opacity: 1, borderRadius: full ? "0px" : "18px" };
    const a = panel.animate(on ? [shut, shown] : [shown, shut], on
      ? { duration: POP_MS, easing: POP_EASE }
      : { duration: 200, easing: "cubic-bezier(.4,0,.8,.4)", fill: "forwards" });
    if (done) a.onfinish = done;
    return a;
  }

  // Composer drafts survive minimize/switch/split/full screen: the view is rebuilt on every
  // mount, so the text is stashed per chat on teardown and put back on the next mount.
  const drafts = new Map();
  function keepDraft(s) {
    if (!s.view || !s.key || !s.view.input) return;
    const v = s.view.input.value;
    if (v) drafts.set(s.key, v); else drafts.delete(s.key);
    E.call("prefSet", { key: "chat.drafts", value: Object.fromEntries(drafts) });
  }
  // Forward: long-press a message, pick a chat in the sessions menu (any gateway), and it is sent
  // there at once, labelled with the chat it came from. The gateways never learn of each other:
  // the text goes out as this user's own turn.
  let fwd = null;
  function forward(text, from) {
    if (!text || !list) return;
    fwd = { text, from };
    list.hint("Forward to\u2026");
    // The floating window has no sessions menu: Eyrie opens (overlay.close keep) and unfloat
    // brings the picker up there.
    if (floating) { E.call("overlayExpand"); return; }
    menu(true);
  }
  // The picked chat is open by now (onPick opens it first); its view sends and shows the row.
  function forwardTo(key, f) {
    const s = slotOf(key);
    if (s && s.view) { s.view.sendForward(f.from, f.text); E.call("haptic", { kind: "tap" }); }
  }
  // Each chat's last view (rows, older pages, scroll spot): switching back paints it as it was
  // and only a diffing resync follows, instead of a reload that refills and pages back on screen.
  const shots = new Map();
  function dropView(s) {
    keepDraft(s);
    if (!s.view) return;
    if (s.key) { shots.delete(s.key); shots.set(s.key, s.view.snapshot()); if (shots.size > MAX) shots.delete(shots.keys().next().value); }
    s.view.destroy(); s.view = null;
  }
  // Native skips message notifications for chats that are on screen.
  function reportViewing() { E.call("viewing", { sessionKeys: slots.filter((s) => s.key).map((s) => s.key) }); }

  function mount(s, key, h) {
    dropView(s);
    const was = s.key && s.key !== key ? heads.get(s.key) : null;
    if (was) toFront(was);
    s.key = key;
    // The shell's inspect reads whose session each pane shows (another gateway's stays private).
    s.el.setAttribute("data-key", key);
    reportViewing();
    s.openedAt = Date.now();
    h.seen = Date.now();
    h.unread = false;
    s.el.querySelector(".n").textContent = h.title;
    s.view = new E.ChatView(s.el.querySelector(".pb"), {
      sessionKey: key, title: h.title, compact: !full, limit: 40, placeholder: "Message " + h.title + "\u2026", seed: s.seed || shots.get(key),
      onForward: forward,
    });
    s.seed = null;
    const d = drafts.get(key);
    if (d && s.view.input) { s.view.input.value = d; s.view.autosize(); s.view.syncAct(); }
    if (s.view.input) {
      let t = 0; const v = s.view;
      v.input.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { if (s.view === v) keepDraft(s); }, 400); });
    }
    s.el.classList.add("on");
    if (s.view.pinned) s.view.toBottom(true);
    placeAll();
  }
  function unmount(s) {
    if (document.activeElement && s.el.contains(document.activeElement)) document.activeElement.blur();
    dropView(s);
    s.key = null;
    s.el.removeAttribute("data-key");
    reportViewing();
    s.el.getAnimations().forEach((a) => a.cancel());
    s.el.classList.remove("on", "act", "drop");
  }
  function fadeIn(el) { return !restoring && !document.hidden && el.animate ? el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180 }) : null; }
  // The chat's own fetch/redraw/paging waits until the panel has finished animating in.
  function settle(s, a) { if (a && s.view) s.view.settle(a.finished); }

  // opts.full: true/false sets the size; omitted keeps the current one. While split, a chat that
  // isn't on screen replaces the active pane; asking for full screen collapses to that one chat.
  // opts.still: no grow-from-head animation (picking up from a previous package version; the
  // slot's `seed`, that version's view snapshot, lets the chat show at once).
  let restoring = false;
  const tap = () => { if (!restoring) E.call("haptic", { kind: "tap" }); };
  function open(key, opts) {
    const h = heads.get(key);
    if (!h) return;
    let want = opts && opts.full != null ? !!opts.full : full;
    const at = slotOf(key);
    if (at) {
      setActive(at);
      if (want && isSplit()) { closePane(other(at)); setFull(true); }
      else if (!isSplit() && want !== full) setFull(want);
      return;
    }
    if (isSplit()) {
      if (want) { closePane(other(act)); }
      else { mount(act, key, h); settle(act, fadeIn(act.el.querySelector(".pb"))); tap(); return; }
    }
    const s = slots[0];
    const switching = !!s.key;
    const org = h.el.getBoundingClientRect(); // where the panel grows from, before the head moves
    if (want !== full) {
      full = want;
      s.el.classList.toggle("full", full);
      s.el.querySelector(".mx").innerHTML = full ? ICON_COLLAPSE : ICON_EXPAND;
    }
    layer.classList.toggle("full", full);
    if (closing) { const c = closing; closing = null; c.onfinish = null; c.cancel(); c.finishNow(); }
    mount(s, key, h);
    setActive(s);
    syncBar();
    E.syncBack();
    placeAll();
    if (switching) settle(s, fadeIn(s.el.querySelector(".pb")));
    else if (!(opts && opts.still)) settle(s, pop(h, true, s.el, null, org));
    E.call("prefSet", { key: "chat.session", value: { key, title: h.title } });
    tap();
  }

  // Second chat: `key` joins the open one as a split (or replaces `target` when already split).
  function openSecond(key, target) {
    const h = heads.get(key);
    if (!h || slotOf(key)) return;
    // The floating window is one chat: a second one just gets its head (native strip).
    if (floating) return;
    if (!anyOpen()) { open(key); return; }
    if (isSplit() || (side && side.mode === "split")) {
      const s = target && target.key ? target : act;
      mount(s, key, h); setActive(s); settle(s, fadeIn(s.el.querySelector(".pb")));
      tap();
      return;
    }
    if (full) setFull(false);
    const s = slots[1];
    mount(s, key, h);
    layer.classList.add("split");
    setActive(s);
    settle(s, fadeIn(s.el));
    syncBar();
    placeAll();
    E.syncBack();
    tap();
  }

  // Close one pane of a split; the other stays as the single chat (moved to the first slot).
  // A snapshot of the closing pane fades out where it was while the survivor grows into the
  // freed room (FLIP), so neither the gap nor the resize snaps. Synchronous: callers may go on
  // to change modes right after.
  function closePane(s) {
    if (!s || !s.key) return;
    if (!isSplit()) { close(); return; }
    if (E.motion && !M.off()) {
      const r = s.el.getBoundingClientRect(), g = s.el.cloneNode(true);
      Object.assign(g.style, { position: "fixed", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", margin: "0", flex: "none", zIndex: "1", pointerEvents: "none" });
      layer.appendChild(g);
      M.exit(g, [{ opacity: 0, transform: "scale(.96)" }, { opacity: 1, transform: "none" }]);
      // Grow via flex-basis rather than a scale transform, so the text never stretches.
      const k = other(s).el, row = getComputedStyle(stack).flexDirection === "row";
      const size = (b) => (row ? b.width : b.height) + "px";
      const was = k.getBoundingClientRect();
      dropPane(s);
      const now = k.getBoundingClientRect();
      // It may also move (the lower pane slides up to the top), so carry the offset too.
      const dx = was.left - now.left, dy = was.top - now.top;
      M.run(k, [{ flexGrow: 0, flexBasis: size(was), transform: `translate(${dx}px,${dy}px)` }, { flexGrow: 0, flexBasis: size(now), transform: "none" }], { duration: M.DUR }).then(() => placeAll());
    } else dropPane(s);
  }
  function dropPane(s) {
    const gone = heads.get(s.key);
    unmount(s);
    if (gone) { toFront(gone); save(); }
    if (s === slots[0]) { slots.reverse(); stack.insertBefore(slots[0].el, slots[1].el); }
    layer.classList.remove("split");
    setActive(slots[0]);
    const h = heads.get(slots[0].key);
    if (h) E.call("prefSet", { key: "chat.session", value: { key: h.key, title: h.title } });
    syncBar();
    placeAll();
    E.syncBack();
  }

  function close() {
    if (isSplit()) unmount(slots[1]);
    if (side && side.mode === "split" && slots[0].key) { const l = side.lost; setAside(null); if (l) l(); }
    layer.classList.remove("split");
    const s = slots[0];
    if (!s.key) return;
    const h = heads.get(s.key);
    const panel = s.el;
    // Shrink back into the head first (origin read while it is still parked), then tear down.
    const origin = h ? originOf(h, panel) : null;
    keepDraft(s);
    s.key = null;
    reportViewing();
    if (h) { park(h); save(); }
    const v = s.view; s.view = null;
    if (document.activeElement && panel.contains(document.activeElement)) document.activeElement.blur();
    const finish = () => {
      closing = null;
      if (v) v.destroy();
      if (s.key) return; // reopened meanwhile
      // Only now: the shrinking pane still shows that conversation until here.
      panel.removeAttribute("data-key");
      panel.getAnimations().forEach((a) => a.cancel());
      panel.classList.remove("on", "act");
      placeAll();
    };
    if (origin && !document.hidden && panel.animate) {
      panel.style.transformOrigin = origin.css;
      const shown = { transform: "none", opacity: 1, borderRadius: full ? "0px" : "18px" };
      closing = panel.animate([shown, { transform: "scale(.12)", opacity: 0, borderRadius: "40px" }],
        { duration: 200, easing: "cubic-bezier(.4,0,.8,.4)", fill: "forwards" });
      closing.onfinish = finish;
      closing.finishNow = finish;
    } else finish();
    layer.classList.remove("full");
    syncBar();
    placeAll();
    E.syncBack();
  }

  // Full screen: the panel grows to fill the stage with its content reflowing as it goes.
  let fullAnim = null;
  function setFull(on) {
    if (!anyOpen() || on === full) return;
    if (on && isSplit()) closePane(other(act));
    // Same as the second chat: the aside pane gives way (its module decides how, opts.drop).
    if (on && side && side.mode === "split") { const d = side.drop; setAside(null); if (d) d(); }
    const s = slots[0], panel = s.el, view = s.view;
    // FLIP on the panel itself: windowed it is fixed to its own frame, not the stack's box.
    const edges = () => { const r = panel.getBoundingClientRect(); return { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", right: "auto", bottom: "auto" }; };
    const from = edges(); // mid-flight if a toggle is still running: reverse from there
    if (fullAnim) { fullAnim.onfinish = fullAnim.oncancel = null; fullAnim.cancel(); fullAnim = null; panel.classList.remove("flip"); }
    const hold = view && view.holdBottom && (view.pinned || view.atBottom());
    full = on;
    panel.classList.toggle("full", on);
    layer.classList.toggle("full", on);
    syncCol();
    syncBar();
    if (view && view.root) view.root.classList.toggle("compact", !on);
    panel.querySelector(".mx").innerHTML = on ? ICON_COLLAPSE : ICON_EXPAND;
    panel.querySelector(".mx").setAttribute("aria-label", on ? "Back to bubble" : "Open full screen");
    applyFrames(); // the frame (or its removal) is part of where the panel lands
    const to = edges();
    if (!document.hidden && panel.animate) {
      // Out of the flow while it flies, so the keyframes' box is the only one it has. Held on
      // the last frame (fill) until the flow takes over in the same task: no frame in between
      // where the panel is fixed with no box (the flicker at the end).
      panel.classList.add("flip");
      const a = panel.animate([{ ...from, borderRadius: on ? "18px" : "0px" }, { ...to, borderRadius: on ? "0px" : "18px" }], { duration: DUR, easing: EASE, fill: "forwards" });
      fullAnim = a;
      a.onfinish = () => { fullAnim = null; panel.classList.remove("flip"); a.cancel(); };
      a.oncancel = () => { fullAnim = null; panel.classList.remove("flip"); };
    }
    if (hold) view.holdBottom(DUR + 120);
    placeAll();
    E.call("haptic", { kind: "tap" });
    E.syncBack();
  }

  // Sessions menu: drops down from the top (landscape: slides in from the left). Toggle with no argument.
  function menu(on) {
    if (!started) return;
    if (on === false || (on == null && menuEl.classList.contains("on"))) { if (fwd != null) { fwd = null; if (list) list.hint(null); } }
    // Docked: always shown; a toggle or close (a pick) just leaves it be.
    if (docked) { if (on) list.load(); else if (list) list.reset(); return; }
    const wasOn = menuEl.classList.contains("on");
    on = on == null ? !wasOn : !!on;
    if (on && !wasOn) fitMenu();
    menuCls("on", on);
    if (!on && list) list.reset();
    // A pull already loaded the list when it began: no second query on its release.
    if (on) { if (!pullLoaded) list.load(); E.call("haptic", { kind: "tap" }); }
    else if (document.activeElement && menuEl.contains(document.activeElement)) document.activeElement.blur();
    pullLoaded = false;
    if (E.topbar && E.topbar.follow) E.topbar.follow();
    E.syncBack();
  }

  // Drag the menu from the top bar: d follows the finger from where it stood when the drag
  // began (down, or right for the landscape drawer); null releases it, and it settles open past
  // a third of the way, shut otherwise. With no bar reserved the menu runs up under the status bar.
  // A shut sheet re-fits without a transition: else, after a rotation, the first pull's catch
  // animation would start from the old orientation's resting spot (top vs left).
  function fitMenu() {
    const tb = E.topbar, cover = !(tb && tb.height && tb.height() > 0), side = wide();
    if (cover === menuEl.classList.contains("cover") && side === menuEl.classList.contains("side")) return;
    const sheet = menuEl.querySelector(".sheet"), shut = !menuEl.classList.contains("on");
    if (shut) sheet.style.transition = "none";
    menuCls("cover", cover); menuCls("side", side);
    if (shut) { void sheet.offsetWidth; sheet.style.transition = ""; }
  }
  // Dock on wide screens: the menu stays open as a sidebar and reserves its width on the left.
  let docked = false, dockMin = DOCK_MIN;
  function syncDock() {
    const d = !!(started && menuEl && E.features && E.features.reserveSides) && innerWidth >= dockMin;
    if (d === docked) return;
    docked = d;
    const sheet = menuEl.querySelector(".sheet");
    pulling = null; endCatch(); cancelAnimationFrame(pullRaf); pullRaf = 0;
    sheet.style.transform = ""; scrim.style.opacity = "";
    menuCls("pull", false);
    menuCls("dock", d);
    menuCls("on", d);
    P.reserve("left", d ? DOCK_W : 0, "chat");
    if (d) list.load(); else list.reset();
    if (E.topbar) { E.topbar.refresh(); if (E.topbar.follow) E.topbar.follow(); }
    placeAll();
    E.syncBack();
  }
  // Menu state lives on both the sheet's layer and the scrim's.
  function menuCls(name, on) { menuEl.classList.toggle(name, on); scrim.classList.toggle(name, on); }
  let pulling = null; // { open: open when the drag began, y: live sheet offset, h: sheet size along the pull, side, top }
  let catchT = null, catchOn = null, pullDy = null, pullRaf = 0, pullLoaded = false;
  function endCatch() {
    clearTimeout(catchT);
    if (catchOn) { menuEl.querySelector(".sheet").removeEventListener("transitionend", catchOn); catchOn = null; }
    menuCls("catch", false);
  }
  // Pointer moves land once per frame; the sheet's size and spot are read when the pull starts,
  // so a move only writes (transform, scrim opacity) and never forces a layout.
  function menuPull(dy) {
    if (!started || docked) return;
    if (dy != null && pulling) { pullDy = dy; if (!pullRaf) pullRaf = requestAnimationFrame(pullFrame); return; }
    cancelAnimationFrame(pullRaf); pullRaf = 0;
    pullStep(dy);
  }
  function pullFrame() { pullRaf = 0; if (pulling && pullDy != null) pullStep(pullDy); }
  function pullStep(dy) {
    const sheet = menuEl.querySelector(".sheet");
    if (dy == null) {
      if (!pulling) return;
      const shown = (pulling.h + pulling.y) / pulling.h, open = shown > (pulling.open ? 2 / 3 : 1 / 3);
      const loaded = !pulling.open;
      pulling = null;
      // Let the release animate from the dragged spot: the inline offset stays for one frame
      // with transitions back on, then hands over to the class.
      endCatch();
      menuCls("pull", false);
      requestAnimationFrame(() => { sheet.style.transform = ""; scrim.style.opacity = ""; pullLoaded = loaded; menu(open); });
      return;
    }
    if (!pulling) {
      const open = menuEl.classList.contains("on");
      // Shut, the sheet's edge starts at the bar's own bottom (the status bar), so it comes
      // down onto the tab rather than growing out of the top edge.
      if (!open) { fitMenu(); list.load(); menuCls("on", true); }
      const side = menuEl.classList.contains("side");
      const from = open || side || !menuEl.classList.contains("cover") ? 0 : menuEl.querySelector(".sheet").offsetTop + (parseFloat(getComputedStyle(sheet).paddingTop) || 0);
      const r = menuEl.getBoundingClientRect();
      const h = Math.max(1, side ? sheet.offsetWidth : sheet.offsetHeight);
      pulling = { open, from, y: 0, side, h, edge: (side ? r.left : r.top) + h };
      // The catch-up ends when the sheet reaches the finger; the timer only backs up a lost event.
      endCatch();
      menuCls("pull", true); menuCls("catch", true);
      catchOn = (e) => { if (!e || (e.target === sheet && e.propertyName === "transform")) endCatch(); };
      sheet.addEventListener("transitionend", catchOn);
      catchT = setTimeout(catchOn, 220);
    }
    pullDy = dy;
    const h = pulling.h;
    pulling.y = clamp((pulling.open ? 0 : pulling.from - h) + dy, -h, 0);
    sheet.style.transform = (pulling.side ? "translateX(" : "translateY(") + pulling.y + "px)";
    scrim.style.opacity = ((h + pulling.y) / h).toFixed(3);
    if (E.topbar && E.topbar.follow) E.topbar.follow();
  }
  // While the menu is open (or being pulled): viewport y of the sheet's bottom edge, or x of the
  // drawer's right edge in landscape. Else null.
  function menuEdge() {
    if (!menuEl || docked || !menuEl.classList.contains("on")) return null;
    if (pulling) return pulling.edge + pulling.y;
    const sheet = menuEl.querySelector(".sheet"), r = menuEl.getBoundingClientRect();
    return menuEl.classList.contains("side") ? r.left + sheet.offsetWidth : r.top + sheet.offsetHeight;
  }

  // Hardware back, innermost first: menu, then minimise the open bubble. In the floating window
  // only an open image is ours: native shrinks the window into its head.
  function back(probe) {
    const m = !docked && menuEl && menuEl.classList.contains("on");
    const img = document.querySelector(".cv-viewer:not(.closing)");
    if (floating) { if (img && !probe) img._close ? img._close() : img.remove(); return !!img; }
    if (probe) return !!(img || m || anyOpen());    if (img) { img._close ? img._close() : img.remove(); return true; }
    if (m) { menu(false); return true; }
    // Split: back closes the chat opened most recently; a second back minimises the one left.
    if (isSplit()) { closePane(slots[0].openedAt > slots[1].openedAt ? slots[0] : slots[1]); return true; }
    if (anyOpen()) { close(); return true; }
    return false;
  }

  // Tapping the head of an open chat minimises it (just that pane while split).
  function toggle(key) { const s = slotOf(key); if (s) closePane(s); else open(key); }

  // A title that is only the key's own words (the key, its uuid tail, or the kind name Who gives
  // a key it knows nothing about) is a placeholder: the session list has the real one.
  function untitled(key, title) {
    return !title || title === key || key.endsWith(":" + title) || title === E.Who.kind(key);
  }
  const titling = new Set();
  async function titleOf(key) {
    if (titling.has(key) || key === E.ChatView.primaryKey()) return;
    titling.add(key);
    try {
      // Session search matches keys too; the raw key (no `@gateway/` prefix) is what it sees.
      const d = await E.rpc("sessions", { search: key.replace(/^@[^/]+\//, ""), limit: 5, subagents: true });
      const hit = ((d && d.sessions) || []).find((s) => s.key === key);
      if (hit && hit.title && !untitled(key, hit.title)) retitle(key, hit.title);
      else E.call("log", { level: "warn", msg: "heads: no title for " + key + (hit ? " (untitled)" : " (no match)") });
    } catch (e) { E.call("log", { level: "warn", msg: "heads: title lookup for " + key + " failed: " + (e && e.message) }); } finally { titling.delete(key); }
  }
  // A lookup that failed (offline right after a wake, a timeout) is asked again whenever the
  // gateway comes back or the page shows: a placeholder never sticks.
  function retitleAll() { for (const h of heads.values()) if (untitled(h.key, h.title)) titleOf(h.key); }
  function retitle(key, title) {
    const h = heads.get(key);
    if (!title || !h || h.title === title) return;
    h.title = title;
    paint(h);
    const s = slotOf(key);
    if (s) {
      s.el.querySelector(".n").textContent = title;
      if (s.view) s.view.retitle(title);
    }
    if (list) list.syncPops();
    save();
  }

  function add(key, title, transient) {
    if (!started || !key) return;
    // A transient head (shown, never saved) never evicts a saved one; it rides over MAX.
    if (!transient && !heads.has(key) && heads.size >= MAX) {
      const oldest = heads.keys().next().value;
      remove(oldest);
    }
    const fresh = !heads.has(key);
    const h = makeHead({ key, title });
    // Before the debounced save: a transient one stays unsaved; a real add (picked, popped,
    // unread) of the same chat promotes it.
    h.transient = !!transient;
    if (fresh) toFront(h);
    if (title) { h.title = title; paint(h); }
    placeAll();
    save();
    if (list) list.syncPops();
    return h;
  }

  async function popUnread() {
    if (!started) return 0;
    let rows;
    // The active agent's unreads, as the sessions menu shows them.
    const st = E.call("state") || {};
    const agentId = Array.isArray(st.capabilities) && st.capabilities.includes("agents") ? E.Who.selected() || undefined : undefined;
    try { rows = (await E.rpc("sessions", { subagents: true, agentId })).sessions || []; } catch (_) { return 0; }
    // The primary session is the main screen's own chat, never a bubble; subagents report to
    // their parent, so only top-level sessions pop.
    const un = rows.filter(r => r.unread && !r.primary && !r.parent).sort((a, b) => (a.at || 0) - (b.at || 0)).slice(-MAX);
    // Onto the front of the pile, oldest first, so the newest ends up in front.
    let n = 0;
    for (const r of un) { const h = add(r.key, r.title); if (h && !slotOf(h.key)) { h.unread = true; toFront(h); paint(h); n++; } }
    if (n) { placeAll(); save(); }
    E.call("haptic", { kind: un.length ? "tap" : "long" });
    return un.length;
  }

  // Most recently opened head other than `except` (never-opened ones fall back to newest added).
  function recent(except) {
    let best = null;
    for (const h of heads.values()) {
      if (h.key === except || slotOf(h.key)) continue;
      if (!best || (h.seen || 0) >= (best.seen || 0)) best = h;
    }
    return best;
  }

  // Panel X: drop this chat. Split: the other pane stays. Single: the next most recent takes over.
  function dismiss(s) {
    const key = s && s.key;
    if (!key) return;
    if (isSplit()) { remove(key); return; }
    const next = recent(key);
    if (next) open(next.key);
    remove(key);
  }

  function remove(key) {
    const h = heads.get(key);
    if (!h) return;
    const s = slotOf(key);
    const wasOpen = !!s && !isSplit();
    if (s) closePane(s);
    heads.delete(key);
    renumber();
    placeAll();
    save();
    if (list) list.syncPops();
    // Shrink away from wherever it sits (a strip head keeps its mini scale); an open one waits
    // for its panel to shrink into it first.
    const base = getComputedStyle(h.el).transform, t = base && base !== "none" ? base + " " : "";
    M.exit(h.el, [{ opacity: 0, transform: t + "scale(.4)" }, { opacity: 1, transform: t + "scale(1)" }], { delay: wasOpen ? 180 : 0 });
  }

  function activity(key, kind) {
    const h = heads.get(key);
    if (!h) return;
    h.busy = kind === "delta";
    if (kind === "final" && !slotOf(key)) h.unread = true;
    paint(h);
  }

  // A chat on screen writing to another session (send / spawn): show the target beside it,
  // unless two chats are already up. Only tools that name a target session count.
  const CROSS = new Set(["sessions_send", "sessions_spawn"]);
  function crossSession(p) {
    // Not while Eyrie is in the background (heads over other apps): nobody sees the target open,
    // and the split would be waiting on return. The floating window is one chat anyway.
    if (!CROSS.has(p.name) || floating || document.hidden || !anyOpen() || isSplit() || !slotOf(p.sessionKey)) return;
    const a = p.args || {};
    const show = (key, title) => {
      if (!key || key === p.sessionKey || isSplit() || !slotOf(p.sessionKey)) return;
      // A hidden agent (the inner-voice reviewer) stays out of sight, same as spill() and the picker.
      if (E.Who.hidden(agentOf(key))) return;
      add(key, title || E.Who.name(key));
      openSecond(key);
    };
    if (a.sessionKey || a.key) { show(a.sessionKey || a.key, a.label); return; }
    // Addressed by label only: resolve it against the session list.
    if (a.label) E.rpc("sessions", { search: a.label, limit: 10, subagents: true }).then((d) => {
      const hit = ((d && d.sessions) || []).find((s) => s.label === a.label || s.title === a.label);
      if (hit) show(hit.key, hit.title);
    }, () => {});
  }

  // Floating window over other apps (OverlayHeads): the native side moved this page into an
  // overlay window and asks for one chat, windowed. Its expand opens Eyrie with the chat still
  // up (overlay.close keep), a head tap or back shrinks it away, its X drops the chat.
  let floating = false;
  function float(key, transient) {
    if (!key) return;
    if (!floating) {
      floating = true;
      document.body.classList.add("floating");
      document.documentElement.classList.add("floating");
      if (menuEl && menuEl.classList.contains("on")) menu(false);
    }
    if (isSplit()) unmount(slots[1]);
    if (side) { const l = side.lost; setAside(null); if (l) l(); }
    if (full) setFull(false);
    // still: the native window grows; a page pop inside it would double the motion.
    launch(key, null, { full: false, transient: !!transient, still: true });
    if (E.syncBack) E.syncBack();
  }
  function unfloat(keep) {
    if (!floating) return;
    floating = false;
    document.body.classList.remove("floating");
    document.documentElement.classList.remove("floating");
    if (!keep) close();
    placeAll();
    if (fwd != null) { if (keep) menu(true); else { fwd = null; if (list) list.hint(null); } }
    if (E.syncBack) E.syncBack();
  }

  // mode: "split" (needs an open chat; returns the pane to lay over, null if it can't) | "full"
  // | null (done). opts.lost: called when the split can't hold any more (its chat closed);
  // opts.drop: called when the chat takes the whole screen (maximize).
  function setAside(mode, opts) {
    if (!started) return null;
    if (mode === "split" && (!anyOpen() || floating)) return null;
    const was = side;
    if (!mode) { if (!was) return null; side = null; }
    else side = { mode, slot: was && was.slot, lost: opts && opts.lost || (was && was.lost), drop: opts && opts.drop || (was && was.drop) };
    if (mode === "split") {
      // Room for one more pane: a second chat goes back to its head, full screen goes windowed.
      if (isSplit()) closePane(slots[0] === act ? slots[1] : slots[0]);
      if (full) setFull(false);
      if (!side.slot) { const el = document.createElement("div"); el.className = "hd-panel on aside"; stack.appendChild(el); side.slot = el; }
      layer.classList.add("split");
    } else {
      if (side && side.slot) { side.slot.remove(); side.slot = null; }
      else if (was && was.slot) was.slot.remove();
      if (!isSplit()) layer.classList.remove("split");
    }
    layer.classList.toggle("aside", !!side);
    syncCol();
    syncBar();
    placeAll();
    return side && side.slot || null;
  }

  // Opens requested before the heads layer starts (the chat launcher mounts before the token).
  let pending = null;
  function launch(key, title, opts) {
    if (!started) { pending = [key, title, opts]; return; }
    key = key || E.ChatView.primaryKey();
    // The overlay's unsaved head (opts.transient) stays unsaved here too.
    if (!heads.has(key)) add(key, title || (key === E.ChatView.primaryKey() ? E.SessionList.primaryTitle() : E.Who.name(key)), !!(opts && opts.transient));
    open(key, opts);
    // opts.at {id, ts}: land on that message instead of the latest.
    const s = opts && opts.at ? slotOf(key) : null;
    if (s && s.view) s.view.reveal(opts.at);
  }
  function last() {
    const s = (E.call("prefGet", { key: "chat.session" }) || {}).value;
    return s && s.key ? s : null;
  }

  // A package update hands what is on screen (open chats, split, size, active pane, each view's
  // rows and scroll) to the new version, which puts it back as it was.
  P.keep("ui", () => {
    const open = slots.filter((s) => s.key);
    return {
      open: open.map((s) => s.key), full, act: act && act.key,
      views: Object.fromEntries(open.filter((s) => s.view).map((s) => [s.key, s.view.snapshot()])),
      marks: Array.from(heads.values()).map((h) => ({ key: h.key, unread: h.unread, busy: h.busy })),
    };
  });
  P.onStop(() => {
    if (!started) return;
    if (saveT) saveNow();
    if (trash && trash.classList.contains("on")) trashState("off");
    for (const s of slots) dropView(s);
    if (list) list.destroy();
  });
  function resumeUi(ui) {
    if (!ui) return;
    for (const m of ui.marks || []) { const h = heads.get(m.key); if (h) { h.unread = !!m.unread; h.busy = !!m.busy; paint(h); } }
    const [a, b] = (ui.open || []).filter((k) => heads.has(k));
    if (!a) return;
    const views = ui.views || {};
    restoring = true;
    slots[0].seed = views[a];
    open(a, { full: !!ui.full && !b, still: true });
    if (b) { slots[1].seed = views[b]; openSecond(b); }
    const s = slotOf(ui.act);
    if (s) setActive(s);
    restoring = false;
  }

  function start() {
    if (started) return;
    started = true;
    build();
    syncDock();
    const dv = (E.call("prefGet", { key: "chat.drafts" }) || {}).value;
    if (dv && typeof dv === "object") for (const k in dv) if (typeof dv[k] === "string" && dv[k]) drafts.set(k, dv[k]);
    const ui = P.kept("ui");
    const saved = (E.call("prefGet", { key: "heads" }) || {}).value;
    restoring = !!ui;
    if (Array.isArray(saved)) for (const s of saved.slice(0, MAX)) if (s && s.key) makeHead(s);
    restoring = false;
    placeAll();
    P.on("session.chat", (p) => p && activity(p.sessionKey, p.state === "delta" ? "delta" : "final"));
    // A run that is only calling tools streams no text; its tool events keep the head busy.
    P.on("session.tool", (p) => {
      if (!p || p.phase !== "start") return;
      activity(p.sessionKey, "delta");
      crossSession(p);
    });
    // The agent's name lands after the primary head is up: retitle it unless it carries its own.
    P.onStop(E.Who.onChange(() => {
      const pk = E.ChatView.primaryKey(), h = heads.get(pk), t = E.SessionList.primaryTitle();
      if (h && (h.title === "Main" || untitled(pk, h.title))) retitle(pk, t);
      for (const x of heads.values()) paint(x);
    }));
    P.on("status", (p) => { if (p && p.state === "connected") retitleAll(); });
    const onVis = () => { if (!document.hidden) retitleAll(); };
    document.addEventListener("visibilitychange", onVis);
    P.onStop(() => document.removeEventListener("visibilitychange", onVis));
    const pk = () => E.ChatView.primaryKey();
    P.on("chat.delta", () => activity(pk(), "delta"));
    P.on("chat.final", (p) => { if (p && p.role === "assistant") activity(pk(), "final"); });
    // Heads moved or closed over other apps (native overlay): take the overlay's word for them.
    P.on("heads.sync", (p) => {
      const keep = new Map(((p && p.heads) || []).filter(s => s && s.key).map(s => [s.key, s]));
      for (const key of Array.from(heads.keys())) if (!keep.has(key)) remove(key);
      for (const [key, s] of keep) {
        const h = heads.get(key);
        if (!h) continue;
        // An open chat's resting spot and rank still count: it goes back there when minimized.
        if (Number.isFinite(s.x)) h.x = s.x;
        if (Number.isFinite(s.y)) h.y = s.y;
        if (s.side === "l" || s.side === "r") h.side = s.side;
        if (Number.isInteger(s.row) || s.row === null) h.row = s.row;
        if (!slotOf(key) && typeof s.unread === "boolean" && s.unread !== !!h.unread) { h.unread = s.unread; paint(h); }
      }
      renumber();
      placeAll();
    });
    if (pending) { const p = pending; pending = null; launch(p[0], p[1], p[2]); }
    resumeUi(ui);
    // Floating opens arrive as live events carrying their chat. A cold page missed the queued
    // one, so it asks takeOpen, which also reports a floating window that is up (protocol 7).
    P.on("overlay.open", (p) => { if (p && p.sessionKey) float(p.sessionKey, p.transient); });
    P.on("overlay.close", (p) => unfloat(!!(p && p.keep)));
    function takeOpen() {
      const p = E.call("takeOpen", { floating: true });
      if (!p || !p.sessionKey) return;
      if (p.floating) float(p.sessionKey, p.transient);
      else launch(p.sessionKey, undefined, p.at ? { at: p.at } : undefined);
    }
    // In-app opens are held natively until taken, so a queued event and the cold start take
    // the same request exactly once.
    P.on("session.open", takeOpen);
    takeOpen();
  }

  P.ready(start);
  P.expose("heads", { setFrame, start, add, popUnread, remove, open, openSecond, close, menu, menuPull, menuEdge, isDocked: () => docked, dockAt: (px) => { dockMin = px > 0 ? px : DOCK_MIN; syncDock(); }, launch, last, isOpen: (key) => key == null ? anyOpen() : !!slotOf(key), isSplit, aside: setAside, asideMode: () => side ? side.mode : null, open2: () => slots.filter(s => s.key).map(s => s.key), isFull: () => full, place: () => { if (started) placeAll(); }, full: (on) => setFull(on == null ? !full : !!on), list: () => Array.from(heads.values()).map(h => ({ key: h.key, title: h.title })) });
})();
