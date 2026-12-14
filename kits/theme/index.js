/*
 * `theme` package: a colour picker the agent shows when the user wants to change the app's look,
 * published as the `theme` service. Not a setting: the agent opens it on request, or skips it and
 * sets colours straight from words with the node command `settings.set {accent?, base?}`.
 *
 *   eyrie.service("theme").open();            // or open({ focus: "base" })
 *   eyrie.service("theme").close(); .isOpen();
 * Opened by modules (settings) on the user's tap; agents use `settings.set`.
 *
 * Two colours drive every surface (shell.css derives the palette from them in oklab):
 *   Accent  any hue; buttons, highlights, the user's own messages.
 *   Main    the dark base every surface is tinted from. The app rejects bright mains (text stays
 *           light), so the picker only offers dark ones.
 * Dragging previews live (CSS vars only); release commits through `setSettings`, which persists
 * and re-themes the native chrome. Hardware back / Done closes; Reset returns to the defaults.
 */
(function () {
  "use strict";
  const E = window.eyrie;
  const P = E.pkg();
  P.style(`
  .th { position:fixed; inset:0; left:var(--reserve-left, 0px); z-index:calc(var(--z-panel, 46) + 1); display:flex; flex-direction:column; justify-content:flex-end; background:color-mix(in srgb, var(--scrim) 0%, transparent); transition:background-color .22s; pointer-events:auto; }
  .th.on { background:color-mix(in srgb, var(--scrim) 45%, transparent); }
  .th-sheet { position:relative; display:flex; flex-direction:column; gap:14px; background:var(--panel); color:var(--text); border-top:1px solid var(--line); border-radius:18px 18px 0 0; box-shadow:0 -8px 28px rgba(0,0,0,.5); transform:translateY(100%); transition:transform .28s var(--ease, cubic-bezier(.2,.8,.2,1)); padding:22px 18px calc(16px + var(--safe-bottom, 0px)); font-size:15px; max-height:calc(100% - var(--safe-top) - 24px); overflow-y:auto; box-sizing:border-box; }
  .th.on .th-sheet { transform:none; }
  .th.side { flex-direction:row; justify-content:flex-end; }
  .th.side .th-sheet { width:min(92%, 400px); max-height:none; padding-top:calc(22px + var(--safe-top, 0px)); border-top:0; border-left:1px solid var(--line); border-radius:18px 0 0 18px; transform:translateX(100%); }
  .th.side.on .th-sheet { transform:none; }
  .th-grab { position:absolute; left:50%; top:7px; width:38px; height:4px; margin-left:-19px; border-radius:2px; background:var(--muted); opacity:.6; }
  .th.side .th-grab { display:none; }
  .th-prev { display:flex; flex-direction:column; gap:6px; padding:12px; border-radius:14px; background:var(--bg); border:1px solid var(--line); }
  .th-prev .b { max-width:75%; padding:8px 12px; border-radius:14px; font-size:14px; }
  .th-prev .bot { background:var(--bot); align-self:flex-start; border-bottom-left-radius:4px; }
  .th-prev .usr { background:var(--user); align-self:flex-end; border-bottom-right-radius:4px; }
  .th-prev .row { display:flex; gap:8px; align-items:center; margin-top:4px; }
  .th-prev .pill { padding:6px 14px; border-radius:16px; background:var(--accent); color:var(--on-accent); font-size:13px; font-weight:600; }
  .th-prev .ghost { padding:5px 13px; border-radius:16px; border:1px solid var(--accent); color:var(--accent); font-size:13px; }
  .th-prev .dot { width:9px; height:9px; border-radius:50%; background:var(--accent); box-shadow:0 0 8px color-mix(in srgb, var(--accent) 70%, transparent); margin-left:auto; }
  .th-sec { display:flex; flex-direction:column; gap:10px; }
  .th-sec > h3 { margin:0 4px; font-size:12px; font-weight:600; letter-spacing:.06em; text-transform:uppercase; color:var(--muted); display:flex; justify-content:space-between; }
  .th-sec > h3 span { font-family:ui-monospace, monospace; letter-spacing:0; text-transform:none; }
  .th-sws { display:flex; gap:10px; flex-wrap:wrap; }
  .th-sw { width:34px; height:34px; border-radius:50%; border:2px solid var(--line); padding:0; box-sizing:border-box; }
  .th-sw.on { border-color:var(--text); box-shadow:0 0 0 2px var(--panel) inset; }
  .th-hue { position:relative; height:30px; border-radius:15px; touch-action:none; border:1px solid var(--line); }
  .th-hue .k { position:absolute; top:50%; width:26px; height:26px; margin:-13px 0 0 -13px; border-radius:50%; border:3px solid var(--text); box-shadow:0 1px 6px rgba(0,0,0,.6); box-sizing:border-box; pointer-events:none; }
  .th-acts { display:flex; gap:10px; justify-content:flex-end; }
  .th-acts button { font:inherit; font-size:14px; min-height:38px; padding:0 18px; border-radius:19px; border:1px solid var(--line); background:none; color:var(--muted); }
  .th-acts .ok { border-color:var(--accent); background:var(--accent); color:var(--on-accent); font-weight:600; }
  .th-acts button:active { filter:brightness(1.15); }
  `);

  const DEF = { accent: "#00E5FF", base: "#080C14" };
  const ACCENTS = ["#00E5FF", "#7C9CFF", "#B388FF", "#FF7AB6", "#FF6E40", "#FFB300", "#34C759", "#E0E4EC"];
  const BASES = ["#080C14", "#0B0B0E", "#0E0A16", "#06110F", "#150A0D", "#0E0D08", "#071018", "#120914"];

  const hex2 = (n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0");
  function hsl(h, s, l) {
    s /= 100; l /= 100;
    const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return ("#" + hex2(f(0) * 255) + hex2(f(8) * 255) + hex2(f(4) * 255)).toUpperCase();
  }
  function hueOf(hex) {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || "");
    if (!m) return 190;
    const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16) / 255);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (!d) return 0;
    const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return (h * 60 + 360) % 360;
  }
  // Hue strip -> colour. Accent: vivid. Main: near-black with a tint (always passes the app's dark check).
  const accentAt = (h) => hsl(h, 100, 62);
  const baseAt = (h) => hsl(h, 45, 6);
  const strip = (fn) => "linear-gradient(90deg," + [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330, 360].map(fn).join(",") + ")";

  let cur = null;
  const side = () => innerWidth > innerHeight;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  function open(opts) {
    if (cur) return cur;
    const st = (E.call("state") || {}).settings || {};
    const orig = { accent: (st.accent || DEF.accent).toUpperCase(), base: (st.base || DEF.base).toUpperCase() };
    const val = Object.assign({}, orig);
    const root = el("div", "th" + (side() ? " side" : ""));
    const sheet = el("div", "th-sheet");
    sheet.appendChild(el("div", "th-grab"));
    root.appendChild(sheet);
    const prev = el("div", "th-prev");
    prev.innerHTML = '<div class="b bot">Pick a colour, I\u2019ll wear it.</div><div class="b usr">This one</div><div class="row"><span class="pill">Done</span><span class="ghost">Allow</span><span class="dot"></span></div>';
    sheet.appendChild(prev);

    const docEl = document.documentElement;
    const preview = (k, hex) => { val[k] = hex; docEl.style.setProperty("--" + k, hex); paint(); };
    const commit = (k) => {
      const r = E.call("setSettings", { [k]: val[k] }) || {};
      if (r.ok === false) { E.log("warn", "theme " + k + ": " + r.error); preview(k, orig[k]); }
    };
    const sections = {};
    function section(k, title, list, at) {
      const sec = el("div", "th-sec");
      const h = el("h3", null, title);
      const code = el("span");
      h.appendChild(code);
      sec.appendChild(h);
      const sws = el("div", "th-sws");
      for (const hex of list) {
        const b = el("button", "th-sw");
        b.style.background = hex;
        b.dataset.hex = hex;
        b.addEventListener("click", () => { E.call("haptic", { kind: "tap" }); preview(k, hex); commit(k); });
        sws.appendChild(b);
      }
      sec.appendChild(sws);
      const hue = el("div", "th-hue");
      hue.style.background = strip(at);
      const knob = el("div", "k");
      hue.appendChild(knob);
      let drag = false;
      const pick = (e) => {
        const r = hue.getBoundingClientRect();
        const t = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
        knob.style.left = t * 100 + "%";
        preview(k, at(t * 360));
      };
      hue.addEventListener("pointerdown", (e) => { drag = true; hue.setPointerCapture(e.pointerId); pick(e); });
      hue.addEventListener("pointermove", (e) => { if (drag) pick(e); });
      const end = () => { if (!drag) return; drag = false; E.call("haptic", { kind: "tap" }); commit(k); };
      hue.addEventListener("pointerup", end);
      hue.addEventListener("pointercancel", end);
      sec.appendChild(hue);
      sheet.appendChild(sec);
      sections[k] = { code, sws, knob, hue };
      knob.style.left = (hueOf(val[k]) / 360) * 100 + "%";
    }
    function paint() {
      for (const k of Object.keys(sections)) {
        const s = sections[k];
        s.code.textContent = val[k];
        for (const b of s.sws.children) b.classList.toggle("on", b.dataset.hex === val[k]);
        s.knob.style.background = val[k];
      }
    }
    section("accent", "Accent", ACCENTS, accentAt);
    section("base", "Main", BASES, baseAt);
    const acts = el("div", "th-acts");
    const reset = el("button", null, "Reset");
    const done = el("button", "ok", "Done");
    acts.appendChild(reset);
    acts.appendChild(done);
    sheet.appendChild(acts);
    reset.addEventListener("click", () => {
      E.call("haptic", { kind: "tap" });
      for (const k of ["accent", "base"]) { preview(k, DEF[k]); sections[k].knob.style.left = (hueOf(DEF[k]) / 360) * 100 + "%"; }
      E.call("setSettings", { accent: DEF.accent, base: DEF.base });
    });
    paint();

    let closed = false;
    const onResize = () => root.classList.toggle("side", side());
    const ctl = {
      close() {
        if (closed) return;
        closed = true;
        window.removeEventListener("resize", onResize);
        root.classList.remove("on");
        setTimeout(() => root.remove(), 300);
        if (cur === ctl) cur = null;
        popBack();
      },
    };
    done.addEventListener("click", () => { E.call("haptic", { kind: "confirm" }); ctl.close(); });
    root.addEventListener("click", (e) => { if (e.target === root) ctl.close(); });
    window.addEventListener("resize", onResize);
    const popBack = P.pushBack((probe) => { if (!probe) ctl.close(); return true; });
    P.node(root);
    cur = ctl;
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add("on")));
    if (opts && opts.focus === "base") setTimeout(() => sections.base.hue.scrollIntoView({ block: "nearest" }), 300);
    return ctl;
  }

  P.onStop(() => { if (cur) cur.close(); });

  // Module surfaces: the same palette lifted a step and turned warmer, so a module reads as a
  // lit room in the same house rather than a second night mode. Derived from --base in oklab:
  // +.06 L (about one card step), the a/b hue rotated 22° off the navy toward violet-warm,
  // chroma x1.25. Navy (h~263°) to ~285° stays in the cool family; going past ~300° reads
  // as purple/brown. Text keeps >12:1, muted lifted to clear 4:1 on the lighter ground.
  // Chat, heads and sheets stay on the root (darker) palette; only stage slots holding a
  // non-chat module get [data-mod].
  const R = "calc((a * .927 - b * .375) * 1.25) calc((a * .375 + b * .927) * 1.25)";
  P.style(`
  #stage .slot[data-mod] {
    --mod-base: oklab(from var(--base) calc(l + .06) ${R});
    --bg: var(--mod-base);
    --sunk: oklab(from var(--mod-base) calc(l - .021) calc(a * .8) calc(b * .8));
    --panel: oklab(from var(--mod-base) calc(l + .015) calc(a * 1.3) calc(b * 1.3));
    --card: oklab(from var(--mod-base) calc(l + .047) calc(a * 1.6) calc(b * 1.6));
    --line: oklab(from var(--mod-base) calc(l + .072) calc(a * 1.6) calc(b * 1.6));
    --press: var(--line);
    --raise: oklab(from var(--mod-base) calc(l + .111) calc(a * 1.85) calc(b * 1.85));
    --muted: #6B7C91;
    background: var(--bg);
  }`);
  const CHAT = new Set(["chat", "head", "voice"]);
  const tag = () => {
    const st = document.getElementById("stage");
    if (!st) return;
    for (const s of st.children) {
      const m = s.firstElementChild && s.firstElementChild.moduleName;
      s.toggleAttribute("data-mod", !!m && !CHAT.has(m));
    }
  };
  const mo = new MutationObserver(tag);
  const watch = () => { const st = document.getElementById("stage"); if (!st) return setTimeout(watch, 200); mo.observe(st, { childList: true, subtree: true }); tag(); };
  watch();
  P.onStop(() => { mo.disconnect(); for (const s of document.querySelectorAll("#stage .slot[data-mod]")) s.removeAttribute("data-mod"); });
  P.provide("theme", { open, close: () => { if (cur) cur.close(); }, isOpen: () => !!cur });
})();
