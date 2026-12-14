/*
 * `settings` package: the settings sheet, published as the `settings` service.
 *
 *   const s = eyrie.service("settings");
 *   s.open();            // or s.open("voice") to scroll to a section
 *   s.close(); s.isOpen();
 *   s.register({ id, title, order, render(host, ctx) })   // -> unregister()
 *
 * The sheet is a list of sections, each drawn by `render` into its own host when the sheet
 * opens (ctx: {close, refresh, onClose, page, el, row, seg}); `page(name, render)` opens a detail
 * page in place, back returns to the list. Any package can add a section; this one ships the built-ins.
 * Values live in prefs (`prefGet`/`prefSet`) or native calls; the sheet holds no state.
 *
 * Bottom sheet in portrait, side panel on the right when the screen is wider than tall. It sits
 * over the scene (which keeps running) and under agent questions (z 50). Hardware back closes it.
 * The native connection screen (`openSettings`) stays the floor: the "Address & pairing" row,
 * and the sessions-panel gear long-press goes straight there.
 */
(function () {
  "use strict";
  const E = window.eyrie;
  const P = E.pkg();
  P.style(`
  .st { position:fixed; inset:0; left:var(--reserve-left, 0px); z-index:var(--z-panel, 46); display:flex; flex-direction:column; justify-content:flex-end; background:color-mix(in srgb, var(--scrim) 0%, transparent); transition:background-color .22s; pointer-events:auto; }
  .st.on { background:color-mix(in srgb, var(--scrim) 60%, transparent); }
  .st-sheet { position:relative; display:flex; flex-direction:column; max-height:calc(100% - var(--safe-top) - 24px); height:min(78vh, 680px); background:var(--panel); color:var(--text); border-top:1px solid var(--line); border-radius:18px 18px 0 0; box-shadow:0 -8px 28px rgba(0,0,0,.5); transform:translateY(100%); transition:transform .28s cubic-bezier(.2,.8,.2,1); will-change:transform; padding-bottom:var(--safe-bottom, 0px); font-size:15px; overflow:hidden; }
  .st.on .st-sheet { transform:none; }
  .st-sheet.drag { transition:none; }
  .st.side { flex-direction:row; justify-content:flex-end; }
  .st.side .st-sheet { height:auto; max-height:none; width:min(92%, 420px); padding-top:var(--safe-top, 0px); border-top:0; border-left:1px solid var(--line); border-radius:18px 0 0 18px; box-shadow:-8px 0 28px rgba(0,0,0,.5); transform:translateX(100%); }
  .st.side.on .st-sheet { transform:none; }
  .st-head { flex:none; display:flex; align-items:center; gap:8px; padding:4px 8px 6px 18px; touch-action:none; }
  .st-grab { position:absolute; left:50%; top:7px; width:38px; height:4px; margin-left:-19px; border-radius:2px; background:var(--muted); opacity:.6; }
  .st.side .st-grab { display:none; }
  .st-title { flex:1; font-size:18px; font-weight:700; padding-top:14px; }
  .st-x { width:40px; height:40px; margin-top:8px; border:0; border-radius:50%; background:none; color:var(--muted); font-size:22px; line-height:1; }
  .st-x:active { background:var(--card); }
  .st-body { flex:1; min-height:0; overflow-y:auto; overscroll-behavior:contain; padding:0 14px 18px; display:flex; flex-direction:column; gap:14px; }
  .st-sec { display:flex; flex-direction:column; gap:8px; }
  .st-sec > h3 { margin:6px 4px 0; font-size:12px; font-weight:600; letter-spacing:.06em; text-transform:uppercase; color:var(--muted); }
  .st-card { background:var(--card); border:1px solid var(--line); border-radius:14px; overflow:hidden; }
  .st-row { display:flex; align-items:center; gap:12px; min-height:48px; padding:8px 14px; box-sizing:border-box; }
  .st-row + .st-row { border-top:1px solid var(--line); }
  .st-row .l { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; }
  .st-row .d { font-size:12px; color:var(--muted); overflow-wrap:anywhere; }
  .st-row .v { color:var(--muted); font-size:13px; text-align:right; max-width:55%; overflow-wrap:anywhere; }
  .st-row.tap:active { background:var(--press); }
  .st-dot { width:9px; height:9px; border-radius:50%; background:var(--muted); flex:none; }
  .st-dot.connected, .st-dot.granted { background:var(--ok, #34C759); }
  .st-dot.connecting, .st-dot.partial { background:var(--warn, #FFB300); }
  .st-dot.disconnected, .st-dot.denied { background:var(--danger); }
  .st-seg { display:flex; background:var(--bg); border:1px solid var(--line); border-radius:12px; padding:3px; gap:3px; flex:none; }
  .st-seg button { border:0; background:none; color:var(--muted); font:inherit; font-size:13px; padding:7px 10px; border-radius:9px; min-height:34px; }
  .st-seg button.on { background:var(--accent); color:var(--on-accent); font-weight:600; }
  .st-btn { border:1px solid var(--accent); background:none; color:var(--accent); font:inherit; font-size:13px; padding:7px 14px; border-radius:16px; flex:none; min-height:34px; }
  .st-row .chev { color:var(--muted); font-size:18px; line-height:1; }
  .st-sub { display:none; }
  .st.sub .st-body { display:none; }
  .st.sub .st-sub { display:flex; flex:1; min-height:0; overflow-y:auto; overscroll-behavior:contain; padding:0 14px 18px; flex-direction:column; gap:8px; }
  .st-back { width:40px; height:40px; margin:8px 0 0 -10px; border:0; border-radius:50%; background:none; color:var(--muted); font-size:26px; line-height:1; display:none; }
  .st.sub .st-back { display:block; }
  .st-back:active { background:var(--card); }
  .st-sub > h3 { margin:10px 4px 0; font-size:12px; font-weight:600; letter-spacing:.06em; text-transform:uppercase; color:var(--muted); }
  .st-cap .v { font-family:ui-monospace, monospace; font-size:11px; }
  .st-note { color:var(--muted); font-size:12px; margin:2px 4px; line-height:1.4; }
  .st-mi { width:34px; height:34px; border-radius:9px; flex:none; display:flex; align-items:center; justify-content:center; background:var(--raise, var(--bg)) center/70% no-repeat; color:var(--muted); font-weight:700; font-size:15px; overflow:hidden; }
  .st-mi.open { background-color:color-mix(in srgb, var(--accent) 22%, var(--card)); color:var(--accent); }
  .st-mi img { width:100%; height:100%; object-fit:contain; }
  .st-row .t { display:flex; align-items:center; gap:6px; }
  .st-off { display:inline-flex; color:var(--ok, #34C759); flex:none; }
  .st-off svg { width:15px; height:15px; }
  .st-row.lib .t { color:var(--muted); }
  `);

  const sections = new Map(); // id -> {id, title, order, render}
  let cur = null;

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  /** A row: label (+ detail), and a right-hand value string or node. */
  function row(label, detail, right, onTap) {
    const r = el("div", "st-row" + (onTap ? " tap" : ""));
    const l = el("div", "l");
    l.appendChild(el("div", "t", label));
    if (detail) l.appendChild(el("div", "d", detail));
    r.appendChild(l);
    if (right != null) r.appendChild(typeof right === "string" ? el("div", "v", right) : right);
    if (onTap) r.addEventListener("click", onTap);
    return r;
  }
  function seg(options, value, onPick) {
    const s = el("div", "st-seg");
    for (const [v, label] of options) {
      const b = el("button", v === value ? "on" : "", label);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        for (const x of s.children) x.classList.toggle("on", x === b);
        E.call("haptic", { kind: "tap" });
        onPick(v);
      });
      s.appendChild(b);
    }
    return s;
  }
  const helpers = { el, row, seg };

  function register(sec) {
    if (!sec || !sec.id || typeof sec.render !== "function") throw new Error("section needs id and render");
    sections.set(sec.id, { order: 50, title: sec.id, ...sec });
    if (cur) cur.refresh();
    return () => { if (sections.get(sec.id) && sections.get(sec.id).render === sec.render) { sections.delete(sec.id); if (cur) cur.refresh(); } };
  }

  const side = () => innerWidth > innerHeight;

  function open(focus) {
    if (cur) { if (focus) cur.scrollTo(focus); return cur; }
    const root = el("div", "st" + (side() ? " side" : ""));
    root.innerHTML = '<div class="st-sheet"><div class="st-head"><div class="st-grab"></div><button class="st-back" aria-label="Back">\u2039</button><div class="st-title">Settings</div><button class="st-x" aria-label="Close">\u00d7</button></div><div class="st-body"></div><div class="st-sub"></div></div>';
    const sheet = root.querySelector(".st-sheet"), body = root.querySelector(".st-body"), sub = root.querySelector(".st-sub"), title = root.querySelector(".st-title");
    // One level of detail page (e.g. Harness). Back (button or hardware) returns to the list.
    let popSub = null;
    const closeSub = () => {
      if (!popSub) return;
      const p = popSub; popSub = null; p();
      root.classList.remove("sub"); sub.textContent = ""; title.textContent = "Settings";
    };
    P.node(root);
    let closed = false, offs = [];
    const ctl = {
      close() {
        if (closed) return;
        closed = true;
        closeSub();
        for (const f of offs) { try { f(); } catch (e) {} }
        offs = [];
        root.classList.remove("on");
        setTimeout(() => root.remove(), 300);
        if (cur === ctl) cur = null;
        popBack();
      },
      refresh() { if (!closed) draw(); },
      scrollTo(id) { const s = body.querySelector('[data-sec="' + id + '"]'); if (s) s.scrollIntoView({ block: "start", behavior: "smooth" }); },
      /** Run fn on close (listeners a section added). */
      onClose(fn) { offs.push(fn); },
      /** A detail page over the list: render(host) fills it; back returns. */
      page(name, render) {
        closeSub();
        title.textContent = name;
        root.classList.add("sub");
        sub.scrollTop = 0;
        try { render(sub); } catch (e) { sub.appendChild(el("div", "st-row d", "Page failed: " + (e && e.message || e))); }
        popSub = P.pushBack((probe) => { if (!probe) closeSub(); return true; });
      },
    };
    function draw() {
      for (const f of offs) { try { f(); } catch (e) {} }
      offs = [];
      const top = body.scrollTop;
      body.textContent = "";
      const list = Array.from(sections.values()).sort((a, b) => a.order - b.order || String(a.title).localeCompare(b.title));
      for (const s of list) {
        const box = el("div", "st-sec");
        box.dataset.sec = s.id;
        box.appendChild(el("h3", null, s.title));
        const host = el("div");
        box.appendChild(host);
        try { s.render(host, { close: ctl.close, refresh: ctl.refresh, onClose: ctl.onClose, page: ctl.page, ...helpers }); }
        catch (e) { host.appendChild(el("div", "st-row d", "Section failed: " + (e && e.message || e))); E.log("error", "settings " + s.id + ": " + (e && e.stack || e)); }
        if (host.childNodes.length) body.appendChild(box);
      }
      body.scrollTop = top;
    }
    root.addEventListener("click", (e) => { if (e.target === root) ctl.close(); });
    root.querySelector(".st-x").addEventListener("click", () => ctl.close());
    root.querySelector(".st-back").addEventListener("click", () => { E.call("haptic", { kind: "tap" }); closeSub(); });
    // Drag the header down to dismiss (bottom sheet only).
    const head = root.querySelector(".st-head");
    let y0 = null, dy = 0;
    head.addEventListener("pointerdown", (e) => { if (root.classList.contains("side") || e.target.closest(".st-x, .st-back")) return; y0 = e.clientY; dy = 0; sheet.classList.add("drag"); head.setPointerCapture(e.pointerId); });
    head.addEventListener("pointermove", (e) => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); sheet.style.transform = "translateY(" + dy + "px)"; });
    const end = () => { if (y0 == null) return; y0 = null; sheet.classList.remove("drag"); sheet.style.transform = ""; if (dy > 90) ctl.close(); };
    head.addEventListener("pointerup", end);
    head.addEventListener("pointercancel", end);
    const onResize = () => { if (!closed) root.classList.toggle("side", side()); };
    window.addEventListener("resize", onResize);
    const popBack = P.pushBack((probe) => { if (!probe) ctl.close(); return true; });
    const closeBase = ctl.close;
    ctl.close = () => { window.removeEventListener("resize", onResize); closeBase(); };
    cur = ctl;
    draw();
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add("on")));
    if (focus) setTimeout(() => ctl.scrollTo(focus), 320);
    return ctl;
  }

  // ---------- built-in sections ----------

  const state = () => E.call("state") || {};

  register({
    id: "connection", title: "Connection", order: 10,
    render(host, c) {
      const s = state();
      const card = el("div", "st-card");
      const dot = el("span", "st-dot " + (s.connection || ""));
      const status = c.row("Status", s.connectionText || s.connection || "unknown", dot);
      card.appendChild(status);
      card.appendChild(c.row("Harness", (s.protocol ? "protocol " + s.protocol : "") + ((s.capabilities || []).length ? " \u00b7 " + s.capabilities.length + " capabilities" : ""), "\u203a", () => { E.call("haptic", { kind: "tap" }); c.page("Harness", harnessPage); }));
      card.appendChild(c.row("Address & pairing", "Native screen, works even if this sheet breaks", "\u203a", () => E.call("openSettings")));
      host.appendChild(card);
      c.onClose(E.on("status", (p) => {
        if (!p) return;
        dot.className = "st-dot " + (p.state || "");
        status.querySelector(".d").textContent = p.text || p.state || "";
      }));
    },
  });

  // What each harness capability lets the app do. Unknown names still list, without a note.
  const CAPS = {
    sessions: ["Sessions", "List and switch conversations"],
    history: ["History", "Load past messages of a session"],
    mediaPreview: ["Media preview", "Show images and files the agent sends"],
    attachments: ["Attachments", "Send photos and files from the phone"],
    renameSession: ["Rename", "Rename a session (hold it in the list)"],
    deleteSession: ["Delete", "Delete a session (swipe it right in the list)"],
    markRead: ["Read state", "Unread dots clear once you've seen a reply"],
    abort: ["Stop", "Stop a reply that is still running"],
    questions: ["Questions", "The agent can ask you things with choices"],
    secretStore: ["Secrets", "Answers with keys or passwords go straight to the harness, not the chat"],
    resolveUrl: ["Harness links", "Open links and media hosted by the harness"],
    routeLink: ["Link routing", "Links to sessions open inside the app"],
    automationRun: ["Automations", "Open scheduled runs and their transcripts"],
    agents: ["Agents", "More than one agent: pick one above the session list"],
  };
  function harnessPage(host) {
    const s = state(), caps = (s.capabilities || []).slice().sort();
    const top = el("div", "st-card");
    top.appendChild(row("Status", s.connectionText || null, el("span", "st-dot " + (s.connection || ""))));
    top.appendChild(row("Protocol", "Version of the app \u2194 harness wire format", s.protocol != null ? String(s.protocol) : "unknown"));
    if (s.gateway || s.url) top.appendChild(row("Address", null, String(s.gateway || s.url)));
    host.appendChild(top);
    host.appendChild(el("h3", null, "Capabilities \u00b7 " + caps.length));
    host.appendChild(el("div", "st-note", "What the connected harness supports. Anything missing is hidden in the app instead of failing when used. Can change after a reconnect."));
    const card = el("div", "st-card");
    for (const k of caps) {
      const m = CAPS[k];
      const r = row(m ? m[0] : k, m ? m[1] : null, k);
      r.classList.add("st-cap");
      card.appendChild(r);
    }
    if (!caps.length) card.appendChild(row("None reported", null, null));
    host.appendChild(card);
  }

  // Agents shown or hidden (picker + notifications). The rule and the pref live in the chat
  // package (E.Who); without it there is no picker to hide from, so no section.
  register({
    id: "agents", title: "Agents", order: 35,
    render(host, c) {
      const s = state();
      if (!Array.isArray(s.capabilities) || !s.capabilities.includes("agents") || !E.Who || !E.Who.setHidden) return;
      const card = el("div", "st-card");
      card.appendChild(c.row("Loading\u2026"));
      host.appendChild(card);
      E.rpc("agents", {}).then((d) => {
        const list = (d && d.agents) || [];
        card.textContent = "";
        if (!list.length) { card.appendChild(c.row("No agents")); return; }
        const multi = new Set(list.map((a) => a.gateway ? a.gateway.id : "")).size > 1;
        for (const a of list) {
          const gw = multi && a.gateway ? a.gateway.name || a.gateway.id : null;
          card.appendChild(c.row(a.name || a.id, gw, c.seg([["show", "Shown"], ["hide", "Hidden"]], E.Who.hidden(a.id) ? "hide" : "show",
            (m) => E.Who.setHidden(a.id, m === "hide"))));
        }
      }, (e) => { card.textContent = ""; card.appendChild(c.row("Couldn\u2019t load agents", String(e && e.message || e))); });
      host.appendChild(el("div", "st-note", "Hidden agents stay out of the agent picker and send no notifications."));
    },
  });

  register({
    id: "voice", title: "Voice", order: 40,
    render(host, c) {
      const s = state();
      const mode = (s.audioOutput && s.audioOutput.mode) || "auto";
      const card = el("div", "st-card");
      card.appendChild(c.row("Call audio", null, c.seg([["auto", "Auto"], ["speaker", "Speaker"], ["earpiece", "Earpiece"]], mode, (m) => E.call("audioOutput", { mode: m }))));
      host.appendChild(card);
    },
  });

  register({
    id: "agent", title: "Agent access", order: 45,
    render(host, c) {
      const card = el("div", "st-card");
      // Only the native settings screen flips this; a page can't grant the agent the phone.
      const btn = el("button", "st-btn", "Change");
      btn.onclick = () => E.call("openSettings");
      card.appendChild(c.row("Phone actions " + (state().agentPhone ? "on" : "off"), "Camera, location, clipboard, opening apps, media and volume, alarms, alerts, file downloads", btn));
      host.appendChild(card);
      host.appendChild(el("div", "st-note", "Off: the agent can still talk, speak and change what Eyrie shows, but can't touch the rest of the phone. Changed in the app's own settings."));
    },
  });

  const PERMS = [["mic", "Microphone", "Voice calls"], ["camera", "Camera", "Photos from the attach sheet"], ["media", "Photos & videos", "Gallery in the attach sheet"], ["files", "All files", "Files tab in the attach sheet"], ["notifications", "Notifications", "Replies while the app is closed"], ["overlay", "Display over other apps", "Chats floating over other apps"], ["location", "Location", "When the agent asks where you are"], ["alarms", "Alarms & reminders", "Timers that fire on the minute"]];
  register({
    id: "permissions", title: "Permissions", order: 50,
    render(host, c) {
      const card = el("div", "st-card");
      host.appendChild(card);
      const names = PERMS.map((p) => p[0]);
      const paint = (states) => {
        card.textContent = "";
        for (const [n, label, why] of PERMS) {
          const v = states[n] || "denied";
          if (v === "unavailable") continue; // not in this build
          const right = el("div");
          right.style.cssText = "display:flex;align-items:center;gap:10px";
          right.appendChild(el("span", "st-dot " + v));
          const ask = () => E.rpc("permission", { action: "request", names: [n] }, 120000).then(recheck, () => {});
          // Granted (or partly): Android's own page is where it changes; the app can't revoke.
          const sys = () => { E.call("haptic", { kind: "tap" }); E.call("openAppSettings", { name: n }); };
          if (v === "granted") right.appendChild(el("span", "chev", "\u203a"));
          else {
            const b = el("button", "st-btn", "Allow");
            b.addEventListener("click", (e) => { e.stopPropagation(); ask(); });
            right.appendChild(b);
          }
          card.appendChild(c.row(label, why, right, v === "denied" ? ask : sys));
        }
      };
      // First paint runs during render, before the section is attached, so it can't gate on isConnected.
      let live = false;
      const recheck = () => { const r = E.call("permission", { action: "check", names }); if (!live || card.isConnected) paint((r && r.state) || {}); };
      recheck();
      live = true;
      // Back from Android's settings page: states may have changed.
      const onVis = () => { if (document.visibilityState === "visible") recheck(); };
      document.addEventListener("visibilitychange", onVis);
      c.onClose(() => document.removeEventListener("visibilitychange", onVis));
    },
  });

  // Works with no agent and no connection: a plane, as in airplane mode.
  const ICON_OFFLINE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z"/></svg>';
  /** A package a person can open: its manifest has `launch` and it doesn't need the agent. */
  const openable = (m) => !!(m && m.launch) && !(m.needs || []).includes("agent");
  const offline = (m) => openable(m) && !(m.needs || []).length;
  function moduleIcon(m) {
    const box = el("div", "st-mi" + (openable(m) ? " open" : ""));
    const letter = () => { box.textContent = (m.title || m.name).charAt(0).toUpperCase(); };
    if (m.icon) {
      const img = document.createElement("img");
      img.alt = "";
      img.onerror = () => { img.remove(); letter(); };
      img.src = E.pkgUrl(m.name, m.icon) + "?v=" + encodeURIComponent(m.version || "");
      box.appendChild(img);
    } else letter();
    return box;
  }

  register({
    id: "about", title: "Modules", order: 90,
    render(host, c) {
      const card = el("div", "st-card");
      host.appendChild(card);
      // Opening is a native call since bridge protocol 2; older APKs just list.
      const canOpen = (E.call("state") || {}).protocol >= 2;
      const paint = () => {
        card.textContent = "";
        const r = E.call("moduleList");
        const list = r && r.ok ? r.installed || [] : ["chat", "picker", "settings", "theme", "files", "site", "web", "workboard"]
          .map((n) => E.call("modulePackage", { name: n })).filter((x) => x && x.ok);
        // Things people open first, by title; the app's own parts (libraries, agent-driven) after.
        list.sort((a, b) => (openable(b) - openable(a)) || (a.title || a.name).localeCompare(b.title || b.name));
        // Probe: an empty name answers "not installed" on APKs that can delete, "unknown method" before.
        const canRemove = (E.call("moduleRemove", { name: "" }) || {}).error === "not installed";
        for (const m of list) {
          const go = canOpen && openable(m) ? () => {
            const res = E.call("openModule", { name: m.name }) || {};
            if (!res.ok) { E.log("warn", "open " + m.name + ": " + res.error); E.call("haptic", { kind: "reject" }); return; }
            E.call("haptic", { kind: "tap" });
            c.close();
          } : null;
          const r = row(m.title || m.name, m.title && m.title !== m.name ? m.name : null, m.version, go);
          if (!openable(m)) r.classList.add("lib");
          r.insertBefore(moduleIcon(m), r.firstChild);
          if (offline(m)) {
            const b = el("span", "st-off");
            b.innerHTML = ICON_OFFLINE;
            b.title = "Works offline";
            b.setAttribute("aria-label", "Works offline");
            r.querySelector(".t").appendChild(b);
          }
          r.dataset.mod = m.name;
          // This sheet can't delete itself.
          if (canRemove && m.name !== "settings") r.dataset.del = "1";
          card.appendChild(r);
        }
      };
      const del = (r) => {
        const res = E.call("moduleRemove", { name: r.dataset.mod }) || {};
        if (!res.ok) { E.log("warn", "remove " + r.dataset.mod + ": " + res.error); return false; }
        E.call("haptic", { kind: "confirm" });
        return true;
      };
      // Swipe comes from the chat package; without it, hold + confirm.
      if (E.Swipe) c.onClose(E.Swipe.attach(card, { row: ".st-row", can: (r) => r.dataset.del === "1", onDelete: del }));
      else {
        let t = null;
        const stop = () => clearTimeout(t);
        card.addEventListener("pointerdown", (e) => { const r = e.target.closest(".st-row"); if (r && r.dataset.del === "1") t = setTimeout(() => { if (confirm("Delete " + r.dataset.mod + "?") && del(r)) setTimeout(paint, 50); }, 520); });
        for (const ev of ["pointerup", "pointercancel", "pointermove"]) card.addEventListener(ev, stop);
      }
      const note = el("div", "st-note");
      if (canOpen) {
        const ic = el("span", "st-off");
        ic.innerHTML = ICON_OFFLINE;
        note.append("Tap a module to open it. ", ic, " works with no connection. ");
      }
      note.append(E.Swipe ? "Swipe a module right to delete it." : "Hold a module to delete it.");
      host.appendChild(note);
      paint();
      c.onClose(E.on("module.updated", () => setTimeout(paint, 50)));
    },
  });

  P.onStop(() => { if (cur) cur.close(); });
  P.provide("settings", { open, close: () => { if (cur) cur.close(); }, isOpen: () => !!cur, register });
})();
