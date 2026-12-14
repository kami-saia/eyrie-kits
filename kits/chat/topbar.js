/*
 * Top bar: the chat feature's header, drawn in the overlay layer. Avatar (the agent picked in the
 * sessions panel: its `avatars` picture or gateway thumb; else the `avatars` package's `agent.img`, else this package's avatar.webp, else the initial letter; a new avatars package
 * repaints it live) with a connection dot and a chat badge, the
 * agent's display name and connection status, and a settings button. Tap opens the sessions menu, hold pops a
 * bubble for every unread session.
 *
 * It reserves its height with `eyrie.reserve("top", …)`, so the stage (every scene) and the
 * bubbles sit below it. The native header only appears in default mode.
 *
 * Three modes, decided by the scene's main module (the biggest visible one):
 *   full  the bar above
 *   lip   just the avatar on a small tab hanging from the top edge, left, center or right; it
 *         reserves nothing, so the module gets the whole screen. Drag it sideways to move it
 *         (remembered in the `topbar.align` pref). The sessions menu drops from it and the
 *         tab rides down on the menu's bottom edge; drag it down (or back up) to pull the menu.
 *         In landscape the lip sits on the left edge instead, so nothing at all hangs over the
 *         short top of the screen: the sessions menu slides in from the left as a drawer and the tab
 *         rides its right edge; drag the tab sideways to pull the menu, up/down to move it along
 *         the edge, snapping to top, middle or bottom (remembered in the `topbar.side` pref).
 *   none  nothing (bubbles stay, they live in the overlay layer either way)
 * First match wins: the main module's `props.topbar`, the scene's `topbar`, the module element's
 * own `topbar` property (a module can set it and call `eyrie.topbar.refresh()`), then lip. Each value is "full" | "lip" | "none" or
 * {mode, align, aligns}; align is "left" | "center" | "right" (the preferred spot) and aligns the
 * spots the module leaves free of UI for the lip. The user's drag picks among aligns and snaps to
 * the nearest one; a saved spot outside them falls back to align, else center, else the first.
 * Only align: the lip is pinned there. Neither: all three, default center. In landscape the lip
 * is on the left edge and `--lip-side` on the root holds its width (0px otherwise).
 */
(function () {
  "use strict";
  const E = window.eyrie;
  const P = E.pkg();
  const BAR = 52, HOLD_MS = 500, LIP = 34, MODES = ["full", "lip", "none"], ALIGNS = ["left", "center", "right"];
  const CHEV = '<svg viewBox="0 0 16 8"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M3 2l5 4 5-4"/></svg>';
  const CHAT = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2z"/></svg>';
  const css = `
  #topbar { position:fixed; left:var(--reserve-left, 0px); right:0; top:0; height:calc(var(--safe-top) + ${BAR}px); padding:var(--safe-top) 14px 0 14px; box-sizing:border-box; display:flex; align-items:center; gap:10px; background:var(--panel); border-bottom:1px solid var(--line); pointer-events:auto; z-index:var(--z-bar, 40); user-select:none; -webkit-user-select:none; touch-action:manipulation; }
  #topbar .who { flex:1; min-width:0; display:flex; align-items:center; gap:10px; height:100%; }
  #topbar .avw { position:relative; width:38px; height:38px; flex:none; }
  #topbar .av { width:38px; height:38px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-weight:700; color:var(--on-accent); background:var(--raise) center/cover no-repeat; overflow:hidden; }
  #topbar .av, #toplip .av { transition:opacity .14s ease, transform .14s ease; }
  #topbar .av.swap, #toplip .av.swap { opacity:0; transform:scale(.82); }
  #topbar .av.letter { background-image:radial-gradient(circle at 40% 35%, var(--accent), var(--accent-deep)); }
  #topbar .dot { position:absolute; right:-1px; bottom:-1px; width:9px; height:9px; border-radius:50%; background:var(--danger); border:2px solid var(--panel); }
  #topbar.connected .dot { background:var(--accent); }
  #topbar.connecting .dot { background:var(--warn, #FFB300); }
  #topbar .badge { position:absolute; right:-5px; top:-5px; width:17px; height:17px; box-sizing:border-box; padding:3px; border-radius:50%; background:var(--raise); border:1.5px solid var(--panel); color:#E8ECF4; display:flex; }
  #topbar .badge svg { width:100%; height:100%; }
  #topbar .tx { min-width:0; }
  #topbar .n { font-weight:700; letter-spacing:.02em; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  #topbar .s { color:var(--muted); font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  #topbar .who:active { background:var(--card); }
  /* Modes slide rather than toggle display: the bar rises out above the screen while the stage
     (which follows --reserve-top) grows under it, and the lip drops in. Uses the standalone
     translate property so the lip's own align transform stays untouched. */
  #topbar { transition:translate .26s cubic-bezier(.2,.8,.2,1), opacity .2s, visibility 0s; }
  #topbar.lip, #topbar.none { translate:0 -100%; opacity:0; visibility:hidden; pointer-events:none; transition:translate .26s cubic-bezier(.2,.8,.2,1), opacity .2s, visibility 0s .26s; }
  #toplip { position:fixed; top:0; height:calc(var(--safe-top) + ${LIP + 18}px); padding:var(--safe-top) 10px 2px; box-sizing:border-box; display:flex; flex-direction:column; translate:0 -110%; opacity:0; visibility:hidden; align-items:center; justify-content:flex-end; background:var(--panel); border:1px solid var(--line); border-top:0; border-radius:0 0 18px 18px; box-shadow:0 6px 18px rgba(0,0,0,.45); pointer-events:auto; z-index:var(--z-bar, 40); user-select:none; -webkit-user-select:none; touch-action:none; left:0; will-change:translate, transform; transition:transform .28s cubic-bezier(.2,.8,.2,1), translate .26s cubic-bezier(.2,.8,.2,1), opacity .2s, visibility 0s .26s; }
  #toplip.on { translate:0 var(--drop, 0px); opacity:1; visibility:visible; transition:transform .28s cubic-bezier(.2,.8,.2,1), translate .26s cubic-bezier(.2,.8,.2,1) .08s, opacity .2s .08s, visibility 0s; }
  #toplip.drag { transition:none; }
  /* Align by transform only (left stays 0): a slide between spots never relayouts. */
  #toplip.left { transform:translateX(8px); } #toplip.center { transform:translateX(calc(50vw - 50%)); } #toplip.right { transform:translateX(calc(100vw - 8px - 100%)); }
  #toplip .avw { position:relative; width:${LIP}px; height:${LIP}px; }
  #toplip .av { width:${LIP}px; height:${LIP}px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-weight:700; color:var(--on-accent); background:var(--raise) center/cover no-repeat; overflow:hidden; }
  #toplip .av.letter { background-image:radial-gradient(circle at 40% 35%, var(--accent), var(--accent-deep)); }
  #toplip .dot { position:absolute; right:-1px; bottom:-1px; width:8px; height:8px; border-radius:50%; background:var(--danger); border:2px solid var(--panel); }
  #toplip.connected .dot { background:var(--accent); }
  #toplip.connecting .dot { background:var(--warn, #FFB300); }
  #toplip .chev { width:16px; height:8px; margin-top:4px; color:var(--muted); display:flex; transition:rotate .32s cubic-bezier(.2,.8,.2,1); }
  #toplip .chev svg { width:100%; height:100%; }
  /* Attached to the open sessions menu: rides its bottom edge (--drop), above the scrim and the
     heads but under the sheet, which covers its status-bar part and its top 1px. */
  #toplip.att { z-index:var(--z-float, 42); transition:transform .28s cubic-bezier(.2,.8,.2,1), translate .32s cubic-bezier(.2,.8,.2,1), opacity .2s, visibility 0s; }
  #toplip.att.drag { transition:none; }
  #toplip.att .chev { rotate:180deg; }
  /* Landscape: a tab on the left edge (top from --lip-y), the chevron pointing into the screen.
     The sessions drawer comes in from the left and the tab rides its right edge (--drop). */
  #toplip.side { left:0; top:var(--lip-y, calc(var(--safe-top) + 8px)); height:auto; padding:7px 7px 9px 5px; transform:none; translate:-110% 0; border-left:0; border-top:1px solid var(--line); border-radius:0 18px 18px 0; box-shadow:6px 0 18px rgba(0,0,0,.45); justify-content:center; }
  #toplip.side.on { translate:var(--drop, 0px) 0; }
  /* Attached, the side tab reaches back under the drawer: fills the gap its rounded corner leaves
     at the top/bottom spots and any frame of lag mid-pull (the sheet draws over the rest). */
  #toplip.side.att::before { content:""; position:absolute; right:100%; top:-1px; bottom:-1px; width:24px; background:var(--panel); border-top:1px solid var(--line); border-bottom:1px solid var(--line); pointer-events:none; }
  #toplip.side .chev { rotate:-90deg; margin-top:8px; }
  #toplip.side.att .chev { rotate:90deg; }
  `;

  let bar = null, lip = null, mode = "full", align = "center", userAlign = null, userSpot = "top";
  // Landscape puts the lip on the left edge (see the header).
  // Viewport aspect, like the CSS media query (screen.orientation lies on some WebViews). The
  // keyboard only shortens the viewport, which never turns portrait into landscape.
  const side = () => window.innerWidth > window.innerHeight;
  const safeTop = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--safe-top")) || 0;
  // The side lip's top at each spot along the left edge; default top, level with a chat window.
  const SPOTS = ["top", "middle", "bottom"];
  function spotY(s) {
    const lo = safeTop() + 8, hi = Math.max(lo, window.innerHeight - (lip ? lip.offsetHeight : 0) - 8);
    return Math.round(s === "bottom" ? hi : s === "middle" ? (lo + hi) / 2 : lo);
  }
  const lipY = () => spotY(userSpot);
  function initial(t) { const m = String(t || "?").match(/[A-Za-z0-9]/); return m ? m[0].toUpperCase() : "\u2022"; }
  // The agent's own name (avatars map / gateway), else the agent-set displayName, else neutral.
  // The picked agent wins: the bar speaks for whoever the sessions panel is on.
  let lastSettings = null;
  function setName(s) {
    if (s !== undefined) lastSettings = s;
    const pick = E.Who.selected && E.Who.selected();
    const name = (E.Who.agentName && E.Who.agentName(pick)) || (lastSettings && lastSettings.displayName) || "Eyrie";
    bar.querySelector(".n").textContent = name;
    if (!(avKey && avKey.startsWith("l:"))) for (const av of [bar.querySelector(".av"), lip.querySelector(".av")]) if (av.classList.contains("letter")) av.textContent = initial(name);
  }
  // The image is swapped in only once it has loaded, so a repaint never flashes the letter. A real
  // change (another agent) fades out, swaps, and fades back in.
  let avSeq = 0, avKey = null, avDone = 0;
  function paintAvatar() {
    const avs = [bar.querySelector(".av"), lip.querySelector(".av")];
    const fallback = E.pkgUrl("chat", "avatar.webp");
    // The agent picked in the sessions panel. A non-default agent with no picture shows its own
    // emoji/initial; only the default agent falls back to the default identity.
    const id = E.Who.selected && E.Who.selected();
    const def = E.Who.defaultAgent && E.Who.defaultAgent();
    const own = id && E.Who.agent(id);
    const label = id && id !== def && !(own && own.img) && E.Who.agentLabel ? E.Who.agentLabel(id) : null;
    const key = label ? "l:" + label : "i:" + ((own && own.img) || ((E.Who.agent() || {}).img) || fallback);
    // Same picture already up and nothing in flight: a repaint (reconnect, settings) is a no-op.
    if (key === avKey && avDone === avSeq) return;
    const seq = ++avSeq;
    const swap = (apply) => {
      if (seq !== avSeq) return;
      const changed = avKey !== null && avKey !== key;
      avKey = key; avDone = seq;
      // A repaint landing mid-fade supersedes it: it must clear the fade too, or the avatar
      // stays invisible (repaints bunch up after a reconnect).
      if (!changed) { for (const av of avs) { apply(av); av.classList.remove("swap"); } return; }
      for (const av of avs) av.classList.add("swap");
      setTimeout(() => {
        if (seq !== avSeq) return;
        for (const av of avs) { apply(av); av.classList.remove("swap"); }
      }, 140);
    };
    if (label) {
      swap((av) => { av.style.backgroundImage = ""; av.classList.add("letter"); av.textContent = label; });
      return;
    }
    const tryLoad = (src) => {
      const img = new Image();
      img.onload = () => swap((av) => { av.classList.remove("letter"); av.textContent = ""; av.style.backgroundImage = 'url("' + src.replace(/"/g, "%22") + '")'; });
      img.onerror = () => { if (seq === avSeq && src !== fallback) tryLoad(fallback); };
      img.src = src;
    };
    tryLoad((own && own.img) || (E.Who.agent() || {}).img || fallback);
  }
  // The dot follows the picked agent's own gateway: an offline secondary shows disconnected even
  // while the primary link (the status event) is up.
  let lastState = null, lastText = "", shownSt, shownTxt;
  function setStatus(state, text) {
    if (state !== undefined) { lastState = state; lastText = text; }
    const pick = E.Who.selected && E.Who.selected();
    const off = E.Who.agentOffline && E.Who.agentOffline(pick);
    const removed = off && E.Who.agentRevoked && E.Who.agentRevoked(pick);
    const st = off ? "disconnected" : lastState;
    const txt = removed ? "Removed by gateway" : off ? "Offline" : (lastText || lastState || "");
    if (st === shownSt && txt === shownTxt) return;
    shownSt = st; shownTxt = txt;
    for (const el of [bar, lip]) for (const c of ["connected", "connecting", "disconnected"]) el.classList.toggle(c, c === st);
    bar.querySelector(".s span").textContent = txt;
  }

  function build() {
    if (bar) return;
    P.style(css);
    bar = document.createElement("div");
    bar.id = "topbar";
    bar.innerHTML = '<div class="who"><div class="avw"><div class="av"></div><span class="dot"></span><span class="badge">' + CHAT + '</span></div><div class="tx"><div class="n"></div><div class="s"><span></span></div></div></div>';
    P.node(bar);
    lip = document.createElement("div");
    lip.id = "toplip";
    lip.innerHTML = '<div class="avw"><div class="av"></div><span class="dot"></span></div><span class="chev">' + CHEV + "</span>";
    P.node(lip);
    for (const av of [bar.querySelector(".av"), lip.querySelector(".av")]) av.classList.add("letter");
    paintAvatar();
    P.onStop(E.Who.onChange(paintAvatar));

    gestures(bar.querySelector(".who"), null);
    gestures(lip, lip);

    userAlign = (E.call("prefGet", { key: "topbar.align" }) || {}).value || null;
    const sp = (E.call("prefGet", { key: "topbar.side" }) || {}).value;
    userSpot = SPOTS.includes(sp) ? sp : "top";
    const s = E.call("state") || {};
    setName(s.settings);
    setStatus(s.connection, s.connectionText);
    P.on("settings", (p) => setName(p));
    P.onStop(E.Who.onChange(() => { setName(); setStatus(); }));
    P.on("status", (p) => p && setStatus(p.state, p.text));

    // Re-decide whenever the scene changes: its props (scene.applied) or its mounted modules
    // (a scene transition renders a little later, and packages define modules late).
    let soon = 0, late = 0;
    P.on("scene.applied", () => { refresh(); clearTimeout(soon); clearTimeout(late); soon = setTimeout(refresh, 60); late = setTimeout(refresh, 1100); });
    const stage = document.getElementById("stage");
    if (stage && window.MutationObserver) {
      const mo = new MutationObserver(refresh);
      mo.observe(stage, { childList: true });
      P.onStop(() => mo.disconnect());
    }
    P.listen(window, "resize", refresh);
    P.onStop(() => { clearTimeout(soon); clearTimeout(late); clearTimeout(detachT); });
    refresh();
  }

  // Tap: sessions menu. Hold: a bubble per unread session. On the lip, a drag along its edge
  // moves it and one away from the edge pulls the menu (left edge: sideways pulls).
  function gestures(el, dragEl) {
    let t = null, held = false, sx = 0, sy = 0, drag = false, down = false, pull = false, sd = false;
    const cancel = () => { if (t) { clearTimeout(t); t = null; } };
    el.addEventListener("pointerdown", (e) => {
      held = false; drag = false; pull = false; down = true; sx = e.clientX; sy = e.clientY; sd = !!dragEl && dragEl.classList.contains("side"); cancel();
      if (dragEl) try { dragEl.setPointerCapture(e.pointerId); } catch (_) {}
      t = setTimeout(() => { t = null; held = true; E.call("haptic", { kind: "long" }); E.heads && E.heads.popUnread(); }, HOLD_MS);
    });
    el.addEventListener("pointermove", (e) => {
      if (!down) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.hypot(dx, dy) > 10) cancel();
      if (!dragEl || held) return;
      const out = sd ? dx : dy, along = sd ? dy : dx;
      if (pull) { E.heads.menuPull(out); return; }
      if (!drag && Math.abs(out) >= 12 && Math.abs(out) > Math.abs(along) && E.heads && E.heads.menuPull) {
        pull = drag = true;
        dragEl.classList.add("drag");
        E.heads.menuPull(out);
        return;
      }
      if (!drag && Math.abs(along) < 12) return;
      drag = true;
      dragEl.classList.add("drag");
      if (sd) { dragEl.style.setProperty("--lip-y", Math.round(e.clientY - dragEl.offsetHeight / 2) + "px"); return; }
      dragEl.style.transform = "translateX(calc(" + Math.round(e.clientX) + "px - 50%))";
    });
    const up = (e) => {
      cancel(); down = false;
      if (!drag) return;
      dragEl.classList.remove("drag");
      if (pull) { pull = false; E.heads.menuPull(null); return; }
      dragEl.style.transform = "";
      if (sd) {
        // Snap to the nearest of top, middle, bottom. Modules keep the left edge clear via --lip-side.
        const y = e.clientY - dragEl.offsetHeight / 2;
        userSpot = SPOTS.reduce((b, s) => Math.abs(spotY(s) - y) < Math.abs(spotY(b) - y) ? s : b, SPOTS[0]);
        E.call("prefSet", { key: "topbar.side", value: userSpot });
      } else {
        const x = e.clientX / window.innerWidth;
        // Snap to the nearest spot the module allows (thirds when it allows all three).
        const at = { left: 1 / 6, center: 1 / 2, right: 5 / 6 };
        userAlign = allowed.reduce((b, a) => Math.abs(at[a] - x) < Math.abs(at[b] - x) ? a : b, allowed[0]);
        if (allowed.length > 1) E.call("prefSet", { key: "topbar.align", value: userAlign });
      }
      E.call("haptic", { kind: "tap" });
      refresh();
    };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", (e) => { if (drag) up(e); else { cancel(); down = false; } });
    el.addEventListener("click", () => { if (held || drag) { held = false; drag = false; return; } E.heads && E.heads.menu(); });
    el.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  // The scene's main module: the biggest visible slot on the stage (later wins a tie, it is on top).
  function mainModule() {
    const stage = document.getElementById("stage");
    let best = null, area = -1;
    for (const slot of stage ? stage.children : []) {
      if (!slot.classList.contains("slot") || slot.classList.contains("hidden") || slot.classList.contains("chrome-head")) continue;
      const el = slot.firstElementChild;
      if (!el) continue;
      const a = slot.offsetWidth * slot.offsetHeight;
      if (a >= area) { area = a; best = el; }
    }
    return best;
  }
  function parse(v) {
    if (typeof v === "string") v = { mode: v };
    if (!v || typeof v !== "object") return null;
    const aligns = Array.isArray(v.aligns) ? v.aligns.filter(a => ALIGNS.includes(a)) : [];
    return { mode: MODES.includes(v.mode) ? v.mode : null, align: ALIGNS.includes(v.align) ? v.align : null, aligns: aligns.length ? aligns : null };
  }
  // The spots the main module leaves free for the lip: its `aligns`, else just its `align`, else all.
  let allowed = ALIGNS;
  function decide() {
    const el = mainModule(), sc = E.scene || {};
    const spec = el && (sc.modules || []).find(m => m && m.instance === el.instance);
    const picks = [parse(spec && spec.props && spec.props.topbar), parse(sc.topbar), parse(el && el.topbar),
];
    const pick = (k) => { for (const p of picks) if (p && p[k]) return p[k]; return null; };
    const pref = pick("align"), aligns = pick("aligns") || (pref ? [pref] : ALIGNS);
    const dflt = pref && aligns.includes(pref) ? pref : aligns.includes("center") ? "center" : aligns[0];
    return { mode: pick("mode") || "lip", align: aligns.includes(userAlign) ? userAlign : dflt, aligns };
  }
  // A full screen chat or a split covers the top edge itself, so the lip slides up out of its way.
  const lipShown = () => mode === "lip" && !(E.heads && E.heads.isDocked && E.heads.isDocked()) && !(E.heads && ((E.heads.asideMode && E.heads.asideMode()) || (E.heads.isOpen() && (E.heads.isFull() || E.heads.isSplit()))));
  // Where the lip sits once settled, from its align (not a rect: it may be mid-slide).
  function lipBox() {
    if (!lip || !lipShown()) return null;
    const w = lip.offsetWidth, h = lip.offsetHeight, W = window.innerWidth;
    if (lip.classList.contains("side")) { const top = lipY(); return { left: 0, right: w, top, bottom: top + h, side: true }; }
    const left = align === "left" ? 8 : align === "right" ? W - 8 - w : (W - w) / 2;
    return { left, right: left + w, top: 0, bottom: h };
  }
  let lastBox = "", lipPad = null, lipSide = null;
  function refresh() {
    if (!bar) return;
    lipPad = null; // insets may have changed (rotation): re-read on the next follow
    const d = decide();
    mode = d.mode; align = d.align; allowed = d.aligns;
    bar.classList.toggle("lip", mode === "lip");
    bar.classList.toggle("none", mode === "none");
    const sd = side();
    if (sd !== lip.classList.contains("side")) { lip.classList.add("drag"); requestAnimationFrame(() => requestAnimationFrame(() => lip.classList.remove("drag"))); }
    lip.classList.toggle("side", sd);
    lip.classList.toggle("on", lipShown());
    for (const a of ALIGNS) lip.classList.toggle(a, !sd && a === align);
    if (sd) lip.style.setProperty("--lip-y", lipY() + "px"); else lip.style.removeProperty("--lip-y");
    P.reserve("top", mode === "full" ? BAR : 0, "chat");
    // Chat heads in the strip make room for the lip.
    const lb = lipBox();
    // Landscape: the side lip's width, so a module can keep its left edge clear (shadow DOM inherits it).
    const ls = lb && lb.side ? Math.ceil(lb.right) + "px" : "0px";
    if (ls !== lipSide) { lipSide = ls; document.documentElement.style.setProperty("--lip-side", ls); }
    const box = JSON.stringify(lb);
    if (box !== lastBox) { lastBox = box; if (E.heads) E.heads.place(); }
    follow();
  }
  // With the sessions menu open (or being pulled) the lip hangs from its bottom edge; once it
  // shuts, the lip rides back up and detaches when it lands.
  let detachT = null, detachOff = null;
  function follow() {
    if (!lip) return;
    const edge = lipShown() && E.heads && E.heads.menuEdge ? E.heads.menuEdge() : null;
    clearTimeout(detachT);
    if (detachOff) { detachOff(); detachOff = null; }
    if (edge != null) {
      // Padding (the safe-top inset) read once per attach, not on every pull frame.
      if (!lip.classList.contains("att") || lipPad == null) lipPad = parseFloat(getComputedStyle(lip).paddingTop) || 0;
      lip.classList.add("att");
      lip.style.setProperty("--drop", (lip.classList.contains("side") ? edge - 1 : edge - 1 - lipPad) + "px");
    } else if (lip.classList.contains("att")) {
      lip.style.setProperty("--drop", "0px");
      // Detach (drop back under the scrim) once the ride home lands, not at a guess: a z-index
      // flip mid-slide showed as a pop. The timer only backs up a lost transitionend.
      const done = () => { lip.removeEventListener("transitionend", onEnd); detachOff = null; clearTimeout(detachT); lip.classList.remove("att"); };
      const onEnd = (e) => { if (e.target === lip && e.propertyName === "translate") done(); };
      lip.addEventListener("transitionend", onEnd);
      detachT = setTimeout(done, 420);
      detachOff = () => lip.removeEventListener("transitionend", onEnd);
    }
  }

  P.ready(build);
  P.expose("topbar", {
    height: () => mode === "full" ? BAR : 0,
    mode: () => mode,
    align: () => align,
    lipBox: () => lipBox(),
    refresh: () => refresh(),
    follow: () => follow(),
  });
})();
