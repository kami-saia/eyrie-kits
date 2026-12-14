/*
 * `files` package: a viewer for one text file (markdown or code), optionally as a diff.
 *
 * As a service, for any package:
 *   const fv = eyrie.service("files");
 *   fv && fv.open({ title, path?, content, before?, sub? });   // -> {close}
 * As a module (agents: ui.scene / module.send):
 *   props: { title, path?, content, before?, sub?, sheet? }   module.send: { patch: {...props} }
 *   `sheet: true` (mount `visible: false`) drives the service sheet instead of rendering inline:
 *   this is how agents show code/files to the owner.
 *
 * `before` (string) turns on the diff: lines only in `content` show as added, lines only in
 * `before` as removed, long unchanged runs fold. `before: ""` = a new file (all added).
 * `actions` (service only): header buttons `[{icon: "undo", label, confirm?, done?, run() -> Promise<string?>}]`.
 * `confirm` (text) arms the button on the first tap and runs on a second within 3 s; `done`
 * (text) shows it spent. The resolved string replaces the label and disables the button.
 * Markdown (`.md` path or no path) renders through `eyrie.md` when a package provides it;
 * anything else shows as monospace text. A Diff | File toggle switches when there is a diff.
 *
 * Opened from the floating window, it brings Eyrie up first and opens there.
 * The sheet opens full screen. With a chat open, dragging it down (or tapping the grab) docks it
 * as the second pane of the chat heads' split (`eyrie.heads.aside`): same layout as two chats,
 * parked heads and the lip retreat in both. Drag further down to close; tap the grab to toggle.
 * What is visible goes out as local event `files.view` {open, snap, title, path, mode, lines?,
 * text, top, scrollHeight, viewHeight} (debounced, on change); `fv.visible()` returns it too.
 */
(function () {
  const E = window.eyrie;
  const P = E.pkg();
  const CSS = `
  .fv { display:flex; flex-direction:column; height:100%; min-height:0; color:var(--text); background:var(--bg); font:15px/1.45 system-ui; }
  .fv-head { flex:none; display:flex; flex-direction:column; gap:4px; padding:10px 12px 10px; background:var(--panel); border-bottom:1px solid var(--line); }
  .fv-grab { align-self:stretch; height:22px; margin:-10px -12px -4px; display:flex; align-items:center; justify-content:center; touch-action:none; }
  .fv-grab::before { content:""; width:36px; height:4px; border-radius:2px; background:var(--line); }
  .fv-head.x { touch-action:none; }
  .fv-top { display:flex; align-items:center; gap:10px; min-width:0; }
  .fv-x { flex:none; width:34px; height:34px; border:0; border-radius:50%; background:transparent; color:var(--muted); font-size:20px; line-height:1; }
  .fv-x:active { background:var(--press); }
  .fv-acts { flex:none; display:flex; gap:4px; }
  .fv-acts:empty { display:none; }
  .fv-a { flex:none; display:flex; align-items:center; gap:6px; height:34px; min-width:34px; padding:0 8px; justify-content:center; border:0; border-radius:17px; background:transparent; color:var(--muted); font:600 12px system-ui; }
  .fv-a svg { width:18px; height:18px; flex:none; }
  .fv-a:active { background:var(--press); }
  .fv-a.arm { background:var(--danger); color:var(--on-accent); padding:0 12px; }
  .fv-a:disabled { opacity:.6; }
  .fv-a span:empty { display:none; }
  .fv-name { flex:1; min-width:0; font-size:16px; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .fv-sub { font-size:12px; color:var(--muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .fv-head.x .fv-sub { padding-left:44px; }
  .fv-tabs { flex:none; display:flex; gap:2px; padding:3px; border-radius:999px; background:var(--raise); }
  .fv-tabs button { border:0; border-radius:999px; background:transparent; color:var(--muted); font:600 12px system-ui; padding:5px 12px; }
  .fv-tabs button[aria-pressed=true] { background:var(--bg); color:var(--text); }
  .fv-stat { font-size:12px; color:var(--muted); }
  .fv-stat .a { color:var(--accent); font-weight:600; } .fv-stat .r { color:var(--danger); font-weight:600; }
  .fv-body { flex:1; min-height:0; overflow:auto; -webkit-overflow-scrolling:touch; }
  .fv-md { padding:12px 14px 40px; overflow-wrap:anywhere; }
  .fv-md pre { background:var(--raise); border:1px solid var(--line); border-radius:8px; padding:8px; white-space:pre-wrap; overflow-wrap:anywhere; font-size:13px; }
  .fv-md code { font-family:ui-monospace,"Roboto Mono",monospace; font-size:13px; background:var(--raise); border-radius:4px; padding:0 4px; }
  .fv-md pre code { background:none; padding:0; }
  .fv-md table { display:block; overflow-x:auto; border-collapse:collapse; margin:8px 0; font-size:13.5px; overflow-wrap:normal; }
  .fv-md th, .fv-md td { padding:5px 10px; border-bottom:1px solid var(--line); text-align:left; vertical-align:top; min-width:4.5em; overflow-wrap:break-word; }
  .fv-md th { font-weight:600; font-size:12px; color:var(--muted); border-bottom-color:var(--muted); white-space:nowrap; }
  .fv-md [data-a=c] { text-align:center; } .fv-md [data-a=r] { text-align:right; }
  .fv-md pre.fm { white-space:pre-wrap; overflow-wrap:anywhere; overflow-x:visible; }
  .fv-md blockquote { margin:4px 0; padding:0 0 0 10px; border-left:3px solid var(--line); color:var(--muted); }
  .fv-md .h { font-weight:600; margin:10px 0 4px; } .fv-md .h1 { font-size:1.3em; } .fv-md .h2 { font-size:1.15em; } .fv-md .h3 { font-size:1.05em; }
  .fv-md ul, .fv-md ol { margin:4px 0; padding-left:22px; } .fv-md a { color:var(--accent); }
  .fv-md .gap { height:8px; } .fv-md hr { border:0; border-top:1px solid var(--line); }
  .fv-src { margin:0; padding:8px 0 40px; font:12.5px/1.5 ui-monospace,"Roboto Mono",monospace; white-space:pre-wrap; overflow-wrap:anywhere; }
  .fv-diff { padding:6px 0 40px; }
  .fv-diff.prose { font:14px/1.5 system-ui; }
  .fv-diff.code { font:12.5px/1.55 ui-monospace,"Roboto Mono",monospace; }
  .fv-ln { display:flex; border-left:3px solid transparent; padding:1px 12px 1px 0; white-space:pre-wrap; overflow-wrap:anywhere; }
  .fv-ln .g { flex:none; width:34px; padding-right:8px; text-align:right; color:var(--muted); opacity:.6; font:11px/1.9 ui-monospace,"Roboto Mono",monospace; user-select:none; }
  .fv-ln .t { flex:1; min-width:0; }
  .fv-ln.add { border-left-color:var(--accent); background:color-mix(in srgb, var(--accent) 12%, transparent); }
  .fv-ln.del { border-left-color:var(--danger); background:color-mix(in srgb, var(--danger) 12%, transparent); }
  .fv-ln.del .t { text-decoration:line-through; text-decoration-color:color-mix(in srgb, var(--danger) 55%, transparent); color:var(--muted); }
  .fv-ln.add + .fv-ln:not(.add):not(.del), .fv-ln.del + .fv-ln:not(.add):not(.del) { margin-top:2px; }
  .fv-fold { display:flex; align-items:center; gap:10px; width:100%; border:0; background:none; color:var(--muted); font:600 11.5px system-ui; padding:8px 12px; }
  .fv-fold::before, .fv-fold::after { content:""; flex:1; height:1px; background:var(--line); }
  .fv-fold:active { color:var(--text); }
  .fv-empty { color:var(--muted); text-align:center; padding:28px; }
  #fvsheet { position:fixed; z-index:var(--z-sheet, 50); pointer-events:auto; overflow:hidden; box-sizing:border-box; background:var(--bg); border:0 solid var(--line); border-radius:0; padding-bottom:var(--safe-bottom); }
  #fvsheet.split { border-width:1px; border-radius:18px; padding-bottom:0; box-shadow:0 14px 40px rgba(0,0,0,.65); }
  #fvsheet.drag { border-top-width:1px; border-radius:18px 18px 0 0; box-shadow:0 -8px 28px rgba(0,0,0,.5); }
  `;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
  const CONTEXT = 3;

  // Line diff: common prefix/suffix trimmed, LCS over the middle. Past ~4M cells it gives up on
  // alignment and shows the middle as removed-then-added, which is still correct, just coarse.
  function diff(a, b) {
    let s = 0;
    while (s < a.length && s < b.length && a[s] === b[s]) s++;
    let ea = a.length, eb = b.length;
    while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
    const out = [];
    for (let i = 0; i < s; i++) out.push([" ", a[i]]);
    const n = ea - s, m = eb - s;
    if (n * m > 4e6) {
      for (let i = s; i < ea; i++) out.push(["-", a[i]]);
      for (let j = s; j < eb; j++) out.push(["+", b[j]]);
    } else {
      const w = m + 1, L = new Uint32Array((n + 1) * w);
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
        L[i * w + j] = a[s + i] === b[s + j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
      let i = 0, j = 0;
      while (i < n || j < m) {
        if (i < n && j < m && a[s + i] === b[s + j]) { out.push([" ", a[s + i]]); i++; j++; }
        else if (j < m && (i >= n || L[i * w + j + 1] >= L[(i + 1) * w + j])) { out.push(["+", b[s + j]]); j++; }
        else { out.push(["-", a[s + i]]); i++; }
      }
    }
    for (let i = ea; i < a.length; i++) out.push([" ", a[i]]);
    return out;
  }

  const lines = (t) => { if (!t) return []; const l = String(t).split("\n"); if (l.length > 1 && l[l.length - 1] === "") l.pop(); return l; };
  // YAML frontmatter reads as a code block, not as a paragraph between two rules.
  const frontmatter = (t) => t.replace(/^---\n([\s\S]*?)\n---(\n|$)/, (_, y, nl) => "```yaml\n" + y + "\n```" + nl);
  const isMd = (path) => !path || /\.(md|markdown|txt)$/i.test(path);

  // One viewer, used by both the sheet and the module.
  function build(host, opts, ctl) {
    host.innerHTML = '<div class="fv"><div class="fv-head' + (ctl ? " x" : "") + '">' + (ctl ? '<div class="fv-grab"></div>' : "") + '<div class="fv-top">' + (ctl ? '<button class="fv-x" aria-label="Close">\u2715</button>' : "") +
      '<div class="fv-name"></div><div class="fv-acts"></div><div class="fv-tabs"></div></div><div class="fv-sub"></div></div><div class="fv-body"></div></div>';
    const $ = (s) => host.querySelector(s);
    if (ctl) $(".fv-x").addEventListener("click", () => ctl.close());
    let o = {}, mode = "diff", rows = null;
    const render = () => {
      const hasDiff = typeof o.before === "string";
      $(".fv-name").textContent = o.title || (o.path ? o.path.split("/").pop() : "File");
      const sub = [o.sub, o.path].filter(Boolean).join(" \u00b7 ");
      let stat = "";
      if (hasDiff) {
        rows = rows || diff(lines(o.before), lines(o.content || ""));
        const add = rows.filter((r) => r[0] === "+").length, del = rows.filter((r) => r[0] === "-").length;
        stat = '<span class="fv-stat"><span class="a">+' + add + '</span> <span class="r">\u2212' + del + "</span></span>";
      }
      $(".fv-sub").innerHTML = (stat ? stat + (sub ? " \u00b7 " : "") : "") + esc(sub);
      $(".fv-sub").style.display = stat || sub ? "" : "none";
      $(".fv-tabs").innerHTML = hasDiff ? ["diff", "file"].map((k) => '<button data-m="' + k + '" aria-pressed="' + (mode === k) + '">' + (k === "diff" ? "Diff" : "File") + "</button>").join("") : "";
      $(".fv-tabs").style.display = hasDiff ? "" : "none";
      acts();
      const body = $(".fv-body");
      body.scrollTop = 0;
      if (hasDiff && mode === "diff") body.innerHTML = diffHtml(rows, isMd(o.path));
      else if (isMd(o.path) && typeof E.md === "function") { body.innerHTML = '<div class="fv-md">' + E.md(frontmatter(o.content || "")) + "</div>"; if (/^---\n/.test(o.content || "")) body.querySelector(".fv-md > pre")?.classList.add("fm"); }
      else body.innerHTML = '<pre class="fv-src">' + esc(o.content || "") + "</pre>";
      if (!o.content && !(hasDiff && mode === "diff")) body.innerHTML = '<div class="fv-empty">Empty file.</div>';
      if (ctl) ctl.seen();
    };
    const ICONS = { undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>' };
    const acts = () => {
      const box = $(".fv-acts");
      box.innerHTML = "";
      for (const a of Array.isArray(o.actions) ? o.actions : []) {
        const b = document.createElement("button");
        b.className = "fv-a";
        b.innerHTML = (ICONS[a.icon] || "") + "<span></span>";
        const say = (t) => { b.querySelector("span").textContent = t || ""; };
        b.setAttribute("aria-label", a.label || a.icon || "");
        if (!ICONS[a.icon]) say(a.label);
        if (a.done) { b.disabled = true; say(a.done); }
        let armT = 0;
        const disarm = () => { clearTimeout(armT); armT = 0; b.classList.remove("arm"); say(ICONS[a.icon] ? "" : a.label); };
        b.addEventListener("click", () => {
          E.call("haptic", { kind: "tap" });
          if (a.confirm && !b.classList.contains("arm")) { b.classList.add("arm"); say(a.confirm); armT = setTimeout(disarm, 3000); return; }
          clearTimeout(armT);
          b.classList.remove("arm");
          b.disabled = true;
          say("\u2026");
          Promise.resolve().then(() => a.run()).then((t) => { a.done = t || "Done"; say(a.done); }, (e) => { b.disabled = false; say("Failed \u00b7 retry"); E.log("warn", "files action: " + (e && e.message || e)); });
        });
        box.appendChild(b);
      }
    };
    if (ctl) $(".fv-body").addEventListener("scroll", () => ctl.seen(), { passive: true });
    host.addEventListener("click", (e) => {
      const t = e.target.closest(".fv-tabs button");
      if (t) { mode = t.dataset.m; E.call("haptic", { kind: "tap" }); render(); return; }
      const f = e.target.closest(".fv-fold");
      if (f) { const keep = host.querySelector('template[data-f="' + f.dataset.f + '"]'); if (keep) { f.replaceWith(keep.content); if (ctl) ctl.seen(); } }
    });
    return {
      set(next) { o = next || {}; rows = null; mode = typeof o.before === "string" ? "diff" : "file"; render(); },
      get: () => o,
      mode: () => mode,
      // What is on screen right now: the blocks/lines inside the body's visible box.
      visible() {
        const body = $(".fv-body"), box = body.getBoundingClientRect();
        if (box.height <= 0) return null;
        const inView = (el) => { const r = el.getBoundingClientRect(); return r.bottom > box.top + 1 && r.top < box.bottom - 1 && r.height > 0; };
        const out = { title: $(".fv-name").textContent, path: o.path || null, mode: typeof o.before === "string" ? mode : "file", top: body.scrollTop, scrollHeight: body.scrollHeight, viewHeight: Math.round(box.height) };
        const lns = [...body.querySelectorAll(".fv-ln, .fv-fold")].filter(inView);
        if (lns.length) {
          const nums = lns.filter((l) => l.classList.contains("fv-ln")).map((l) => +l.querySelector(".g").textContent);
          out.lines = nums.length ? [Math.min(...nums), Math.max(...nums)] : null;
          out.text = lns.map((l) => (l.classList.contains("fv-fold") ? "\u2026 " + l.textContent : (l.classList.contains("add") ? "+ " : l.classList.contains("del") ? "- " : "  ") + l.querySelector(".t").textContent)).join("\n");
        } else {
          const root = body.querySelector(".fv-md, .fv-src, .fv-empty") || body;
          const kids = root.classList.contains("fv-src") ? [root] : [...root.children].filter(inView);
          out.text = kids.map((k) => k.innerText).join("\n");
          if (root.classList.contains("fv-src")) {
            // Monospace source: cut to the visible lines by line height.
            const lh = parseFloat(getComputedStyle(root).lineHeight) || 18, t0 = root.getBoundingClientRect().top;
            const a = Math.max(0, Math.floor((box.top - t0) / lh)), b = Math.ceil((box.bottom - t0) / lh);
            out.lines = [a + 1, b];
            out.text = (o.content || "").split("\n").slice(a, b).join("\n");
          }
        }
        if (out.text.length > 3000) out.text = out.text.slice(0, 3000) + "\u2026";
        return out;
      },
    };
  }

  function diffHtml(rows, prose) {
    if (!rows.some((r) => r[0] !== " ")) return '<div class="fv-empty">No changes.</div>';
    // Gutter shows the line number in the new file (old number for removed lines).
    let na = 0, nb = 0;
    const num = rows.map((r) => (r[0] === "-" ? ++na : r[0] === "+" ? ++nb : (++na, ++nb)));
    const line = (r, i) => '<div class="fv-ln ' + (r[0] === "+" ? "add" : r[0] === "-" ? "del" : "") + '"><span class="g">' + num[i] + '</span><span class="t">' + (esc(r[1]) || " ") + "</span></div>";
    // Changed lines plus CONTEXT around them stay; longer unchanged runs fold into a tap-to-show bar.
    const keep = rows.map(() => false);
    rows.forEach((r, i) => { if (r[0] !== " ") for (let k = Math.max(0, i - CONTEXT); k <= Math.min(rows.length - 1, i + CONTEXT); k++) keep[k] = true; });
    let h = '<div class="fv-diff ' + (prose ? "prose" : "code") + '">', i = 0, f = 0;
    while (i < rows.length) {
      if (keep[i]) { h += line(rows[i], i); i++; continue; }
      let j = i;
      while (j < rows.length && !keep[j]) j++;
      const run = [];
      for (let k = i; k < j; k++) run.push(line(rows[k], k));
      h += '<button class="fv-fold" data-f="' + f + '">' + (j - i) + " unchanged line" + (j - i === 1 ? "" : "s") + '</button><template data-f="' + f + '">' + run.join("") + "</template>";
      f++; i = j;
    }
    return h + "</div>";
  }

  let styled = false;
  const ensureStyle = () => { if (!styled) { styled = true; P.style(CSS); } };

  // Two snaps: "full" (whole screen) and "half", the second pane of the chat heads' split, laid
  // over the empty pane heads keeps for it. While it's up, what is on screen goes out as local
  // event `files.view` (agents: `ui.events`) and `files.visible()` returns the same.
  const cssTop = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--safe-top")) || 0;
  const H = () => E.heads && E.heads.aside ? E.heads : null;
  let sheet = null;
  const EASE = ".26s cubic-bezier(.2,.8,.2,1)";
  function box(s, snap) {
    if (snap === "half" && s.slot && s.slot.isConnected) {
      const r = s.slot.getBoundingClientRect();
      return { l: r.left, t: r.top, w: r.width, h: r.height };
    }
    const l = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--reserve-left")) || 0, t = cssTop();
    // The page keeps its size under the keyboard (--ime): "full" ends at the keys' top edge.
    const ime = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ime")) || 0;
    return { l, t, w: innerWidth - l, h: innerHeight - t - ime };
  }
  function put(el, b, animate) {
    el.style.transition = animate ? ["left", "top", "width", "height", "border-radius"].map(k => k + " " + EASE).join(", ") : "none";
    Object.assign(el.style, { left: b.l + "px", top: b.t + "px", width: b.w + "px", height: b.h + "px" });
  }
  // Re-fit to the pane for a while after a layout change (the chat pane settles over a few frames).
  function track(s) {
    const until = performance.now() + 400;
    const tick = () => { if (sheet !== s || s.drag) return; put(s.el, box(s, s.snap), false); if (performance.now() < until) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }
  function setSnap(s, snap) {
    const h = H();
    if (snap === "half") {
      s.slot = h ? h.aside("split", { lost: () => { if (sheet === s) setSnap(s, "full"); }, drop: () => { if (sheet === s) close(); } }) : null;
      if (!s.slot) snap = "full";
    }
    if (snap === "full") { s.slot = null; if (h) h.aside("full"); }
    s.snap = snap;
    s.el.classList.remove("drag");
    s.el.classList.toggle("split", snap === "half");
    put(s.el, box(s, snap), true);
    if (snap === "half") setTimeout(() => track(s), 270);
    s.seen();
  }
  function close() {
    if (!sheet) return;
    const s = sheet;
    sheet = null;
    s.popBack();
    clearTimeout(s.t);
    const h = H();
    if (h) h.aside(null);
    report(s, null);
    s.el.style.transition = "transform .22s cubic-bezier(.4,0,1,1)";
    s.el.style.transform = "translateY(" + (innerHeight - s.el.getBoundingClientRect().top) + "px)";
    setTimeout(() => s.el.remove(), 240);
  }
  function report(s, v) {
    const data = v ? Object.assign({ open: true, snap: s.snap }, v) : { open: false };
    const key = JSON.stringify(data);
    if (key === s.last) return;
    s.last = key;
    E.call("emit", { module: "files", instance: "sheet", event: "files.view", data, deliver: "local" });
  }
  // The viewer lives in the app: from the floating window, bring Eyrie up first (the chat
  // comes along, overlay.close keep) and open once the page has left floating mode.
  let waiting = null;
  function open(opts) {
    if (document.body.classList.contains("floating")) {
      const first = !waiting;
      waiting = opts;
      if (first) {
        E.call("overlayExpand");
        const t0 = Date.now();
        const tick = () => {
          if (!waiting) return;
          if (document.body.classList.contains("floating") && Date.now() - t0 < 4000) return void setTimeout(tick, 80);
          const o = waiting;
          waiting = null;
          if (!document.body.classList.contains("floating")) show(o);
        };
        setTimeout(tick, 80);
      }
      return { close: () => { waiting = null; close(); } };
    }
    return show(opts);
  }
  function show(opts) {
    if (sheet) { const s = sheet; s.v.set(opts); return { close }; }
    ensureStyle();
    const el = document.createElement("div");
    el.id = "fvsheet";
    P.node(el);
    const s = { el, snap: "full", slot: null, last: null, t: 0, drag: false };
    s.seen = () => { clearTimeout(s.t); s.t = setTimeout(() => { if (sheet === s) report(s, s.v.visible()); }, 250); };
    s.v = build(el, opts, { close, seen: () => s.seen() });
    s.v.set(opts);
    sheet = s;
    const h = H();
    if (h) h.aside("full");
    put(el, box(s, "full"), false);
    E.motion.enter(el, "sheet");
    s.popBack = P.pushBack((probe) => { if (!probe) close(); return true; });
    const canHalf = () => { const x = H(); return !!(x && x.isOpen()); };
    const head = el.querySelector(".fv-head");
    let y0 = null, b0 = null, dy = 0, onGrab = false, at = 0;
    head.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      y0 = e.clientY; b0 = box(s, s.snap); dy = 0; at = e.timeStamp; onGrab = !!e.target.closest(".fv-grab");
      head.setPointerCapture(e.pointerId);
    });
    head.addEventListener("pointermove", (e) => {
      if (y0 == null) return;
      dy = e.clientY - y0;
      if (Math.abs(dy) < 8 && !s.drag) return;
      // Dragging: a bottom sheet under the finger, full width, whatever snap it left.
      if (!s.drag) { s.drag = true; el.classList.add("drag"); el.classList.remove("split"); }
      const f = box(s, "full"), t = Math.max(f.t, b0.t + dy);
      put(el, { l: f.l, t, w: f.w, h: innerHeight - t }, false);
    });
    const end = (e) => {
      if (y0 == null) return;
      y0 = null;
      const was = s.drag;
      s.drag = false;
      if (!was) { if (onGrab && Math.abs(dy) < 8) setSnap(s, s.snap === "full" && canHalf() ? "half" : "full"); return; }
      const top = el.getBoundingClientRect().top, fling = dy / Math.max(1, e.timeStamp - at) > 0.6;
      const half = canHalf() ? Math.round(innerHeight / 2) : null, full = box(s, "full").t;
      // Past the half point (or the middle when there's no half), or flung down from half: gone.
      const gone = half == null ? (top > innerHeight / 3 || (fling && dy > 0)) : (top > half + 60 || (fling && dy > 0 && s.snap === "half"));
      if (gone) return close();
      if (half == null) return setSnap(s, "full");
      setSnap(s, fling ? (dy > 0 ? "half" : "full") : top < (half + full) / 2 ? "full" : "half");
    };
    head.addEventListener("pointerup", end);
    head.addEventListener("pointercancel", end);
    return { close };
  }
  // Once per package, not per sheet: whichever sheet is up re-fits.
  P.listen(window, "resize", () => { if (sheet && !sheet.drag) track(sheet); });
  // The keyboard no longer resizes the page: follow its slide tick by tick, settle after.
  P.on("insets", (p) => { const s = sheet; if (!s || s.drag) return; if (p && p.moving) put(s.el, box(s, s.snap), false); else track(s); });
  const visible = () => (sheet ? Object.assign({ snap: sheet.snap }, sheet.v.visible()) : null);
  P.provide("files", { open, close, isOpen: () => !!sheet, visible, diff });
  P.onStop(close);

  // `sheet: true` = the agent's door to the sheet above (slide-up, Diff | File, half split with
  // the chat): the instance renders nothing (mount it `visible: false`), opens the sheet with its
  // props, `module.send {patch}` updates it, and removing the instance closes it.
  class Files extends eyrie.Module {
    connectedCallback() {
      if (this.props && this.props.sheet) { if (!this._s) this._s = open(this.props); return; }
      if (this._v) return;
      const root = this.shadowRoot || this.attachShadow({ mode: "open" });
      root.innerHTML = "<style>:host{display:block;height:100%}" + CSS + "</style><div style=\"height:100%\"></div>";
      this._v = build(root.lastChild, this.props || {}, null);
      this._v.set(this.props || {});
    }
    update(props) {
      this.props = props || {};
      if (this.props.sheet || this._s) { if (!this._s && this.shadowRoot) { this._v = null; this.shadowRoot.innerHTML = ""; } this._s = open(this.props); }
      else if (this._v) this._v.set(this.props);
      else this.connectedCallback();
    }
    onMessage(msg) {
      if (!msg) return;
      if (msg.patch) this.props = Object.assign({}, this.props, msg.patch);
      if (this._s) { this._s = open(this.props); return; }
      if (this._v) this._v.set(this.props || {});
    }
    onUnmount() {
      if (this._s) { this._s.close(); this._s = null; }
      this._v = null;
      if (this.shadowRoot) this.shadowRoot.innerHTML = "";
    }
  }
  eyrie.define("files", Files);
})();
