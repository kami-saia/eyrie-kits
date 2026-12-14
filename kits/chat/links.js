/*
 * Links tapped in chat. `routeLink` asks the harness whether a URL is one of its own pages: a
 * session opens as a chat head, an automation run opens a read-only run sheet, anything else
 * (or no answer: offline, older build) goes to the system browser.
 *
 * The run sheet shows the run's record (name, status, time, duration, model, tokens) over its
 * transcript, a read-only ChatView fed by `automationHistory`.
 */
(function () {
  "use strict";
  const E = window.eyrie;
  const P = E.pkg();
  const css = `
  #runsheet { position:fixed; left:var(--reserve-left, 0px); right:0; bottom:var(--ime, 0px); top:var(--safe-top); display:flex; flex-direction:column; background:var(--bg); border-top:1px solid var(--line); border-radius:18px 18px 0 0; box-shadow:0 -8px 28px rgba(0,0,0,.5); z-index:var(--z-sheet, 50); pointer-events:auto; color:var(--text); overflow:hidden; }
  #runsheet .rs-head { display:flex; flex-direction:column; gap:6px; padding:12px 14px 10px; background:var(--panel); border-bottom:1px solid var(--line); }
  #runsheet .rs-top { display:flex; align-items:center; gap:10px; min-width:0; }
  #runsheet .rs-x { flex:none; width:34px; height:34px; border:0; border-radius:50%; background:transparent; color:var(--muted); font-size:20px; line-height:1; }
  #runsheet .rs-name { flex:1; min-width:0; font-size:16px; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  #runsheet .rs-chip { flex:none; font-size:11px; font-weight:600; letter-spacing:.04em; text-transform:uppercase; border:1px solid currentColor; border-radius:999px; padding:2px 8px; color:var(--muted); }
  #runsheet .rs-chip.good { color:var(--accent); }
  #runsheet .rs-chip.bad { color:var(--danger); }
  #runsheet .rs-meta { display:flex; flex-wrap:wrap; gap:4px 12px; font-size:12px; color:var(--muted); padding-left:44px; }
  #runsheet .rs-err { font-size:13px; color:var(--danger); padding-left:44px; white-space:pre-wrap; word-break:break-word; max-height:6.2em; overflow-y:auto; }
  #runsheet .rs-body { flex:1; min-height:0; }
  `;

  // Builds older than bridge protocol 1 report no capabilities.
  function can(cap) {
    const st = E.call("state") || {};
    return Array.isArray(st.capabilities) && st.capabilities.includes(cap);
  }
  // Leaving for another app folds the open chat back into its head. A web link always goes
  // through the system chooser: the user picks the app, and work-profile browsers (its Work tab)
  // are offered too. A plain VIEW intent would land in the personal default every time.
  const external = (url) => {
    if (E.heads && E.heads.isOpen()) E.heads.close();
    E.call("openExternal", /^https?:/i.test(url) ? { url, chooser: true } : { url });
  };
  // Device features: what the APK offers, regardless of harness.
  function device(f) {
    const st = E.call("state") || {};
    return Array.isArray(st.device) && st.device.includes(f);
  }

  // `chooser`: a held link's "Open with" skips routing and goes straight to the system picker.
  function open(url, o) {
    url = String(url || "");
    if (o && o.chooser && /^https?:/i.test(url)) return external(url);
    // A setup link opens Eyrie's own pairing confirm, never another app.
    if (/^(?:eyrie|oc)-pair:/i.test(url)) { if (device("pairLink")) E.call("pairLink", { url }); return; }
    if (!/^https?:/i.test(url) || !can("routeLink")) return external(url);
    E.rpc("routeLink", { url }).then((r) => {
      if (r && r.kind === "session" && r.sessionKey) E.heads.launch(r.sessionKey, r.title);
      else if (r && r.kind === "run" && can("automationRun")) openRun(r.job, r.run, url);
      else external(url);
    }, () => external(url));
  }

  let sheet = null;

  function openRun(job, run, url) {
    E.rpc("automationRun", { job, run }).then((r) => show(r), () => external(url));
  }

  const num = (n) => n >= 10000 ? Math.round(n / 1000) + "k" : n >= 1000 ? (n / 1000).toFixed(1) + "k" : String(n);
  function dur(ms) {
    if (!(ms >= 0)) return null;
    const s = Math.round(ms / 1000);
    return s < 60 ? s + "s" : Math.floor(s / 60) + "m " + (s % 60) + "s";
  }
  function when(ts) {
    if (!ts) return null;
    return new Date(ts).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  function tokens(t) {
    if (!t) return null;
    const parts = [];
    if (t.input != null) parts.push(num(t.input) + " in");
    if (t.output != null) parts.push(num(t.output) + " out");
    if (t.cacheRead) parts.push(num(t.cacheRead) + " cached");
    return parts.length ? parts.join(" \u00b7 ") : t.total != null ? num(t.total) + " tokens" : null;
  }

  function show(r) {
    close();
    ensureStyle();
    const el = document.createElement("div");
    el.id = "runsheet";
    const head = document.createElement("div");
    head.className = "rs-head";
    const top = document.createElement("div");
    top.className = "rs-top";
    const x = document.createElement("button");
    x.className = "rs-x";
    x.textContent = "\u2715";
    x.setAttribute("aria-label", "Close");
    const name = document.createElement("div");
    name.className = "rs-name";
    name.textContent = r.name || "Run";
    const chip = document.createElement("span");
    const status = String(r.status || "").toLowerCase();
    chip.className = "rs-chip" + (/^(ok|succeeded)$/.test(status) ? " good" : /^(error|failed)$/.test(status) ? " bad" : "");
    chip.textContent = status || "?";
    top.append(x, name, chip);
    head.appendChild(top);
    const meta = document.createElement("div");
    meta.className = "rs-meta";
    for (const s of [when(r.at), dur(r.durationMs), r.model ? (r.provider ? r.provider + "/" : "") + r.model : null, tokens(r.tokens)]) {
      if (!s) continue;
      const i = document.createElement("span");
      i.textContent = s;
      meta.appendChild(i);
    }
    if (meta.children.length) head.appendChild(meta);
    if (r.error) {
      const err = document.createElement("div");
      err.className = "rs-err";
      err.textContent = r.error;
      head.appendChild(err);
    }
    const body = document.createElement("div");
    body.className = "rs-body";
    el.append(head, body);

    P.node(el);
    const view = new E.ChatView(body, {
      sessionKey: "run:" + r.run, readOnly: true, voice: false,
      fetch: (cursor) => E.rpc("automationHistory", Object.assign({ job: r.job, run: r.run, limit: 60 }, cursor ? { cursor } : {})),
    });
    E.motion.enter(el, "sheet");
    const popBack = P.pushBack((probe) => { if (!probe) close(); return true; });
    sheet = { el, view, popBack };
    x.addEventListener("click", close);
  }

  function close() {
    if (!sheet) return;
    const s = sheet;
    sheet = null;
    s.popBack();
    E.motion.exit(s.el, "sheet").then(() => s.view.destroy());
  }

  let styled = false;
  function ensureStyle() {
    if (styled) return;
    styled = true;
    P.style(css);
  }

  P.onStop(() => { if (sheet) { sheet.view.destroy(); sheet.popBack(); sheet = null; } });
  P.expose("links", { open });
})();
