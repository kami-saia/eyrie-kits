/*
 * Agent questions: a sheet over everything that shows pending `question.requested` records one at
 * a time (oldest first) and answers through `answerQuestion`. A record holds 1–3 questions:
 * single or multi choice (an option's value, else its label, is the answer), free text when a
 * question has no options or allows "other", masked entry for secrets. Cancel declines the whole
 * record. The sheet leaves on `question.resolved` (answered anywhere, cancelled, expired) or at
 * `expiresAtMs`. Hardware back tucks it away; the question stays pending and comes back with
 * the next one, a reconnect or a tap on the pill.
 *
 * Pending records are fetched with `questions` at start and on every reconnect, so nothing asked
 * while the UI was gone is lost.
 *
 * A store-bound secret (`secretStore`) needs the harness's `secretStore` capability. Without it
 * the sheet says so and only offers Cancel, rather than collecting a value it can't hand over.
 */
(function () {
  "use strict";
  const E = window.eyrie;
  const P = E.pkg();
  const css = `
  #qsheet { position:fixed; left:var(--reserve-left, 0px); right:0; bottom:0; max-height:calc(100% - var(--safe-top) - 24px); display:flex; flex-direction:column; box-sizing:border-box; padding:14px 16px calc(14px + var(--safe-bottom, 0px)); margin-bottom:var(--ime, 0px); background:var(--panel); border-top:1px solid var(--line); border-radius:18px 18px 0 0; box-shadow:0 -8px 28px rgba(0,0,0,.5); z-index:var(--z-sheet, 50); pointer-events:auto; color:var(--text); font-size:15px; }
  #qsheet .qs-body { overflow-y:auto; display:flex; flex-direction:column; gap:16px; padding-bottom:4px; }
  #qsheet .qs-q { display:flex; flex-direction:column; gap:8px; }
  #qsheet .qs-head { display:flex; align-items:center; gap:8px; }
  #qsheet .qs-chip { font-size:11px; font-weight:600; letter-spacing:.04em; text-transform:uppercase; color:var(--accent); border:1px solid var(--accent); border-radius:999px; padding:2px 8px; }
  #qsheet .qs-count { margin-left:auto; font-size:12px; color:var(--muted); }
  #qsheet .qs-text { line-height:1.4; white-space:pre-wrap; word-break:break-word; }
  #qsheet .qs-link { color:var(--accent); word-break:break-all; font-size:13px; }
  #qsheet .qs-meta { font-size:12px; color:var(--muted); line-height:1.4; word-break:break-word; }
  #qsheet .qs-opt { display:flex; gap:10px; align-items:flex-start; padding:10px 12px; border:1px solid var(--line); border-radius:12px; background:var(--card); }
  #qsheet .qs-opt.on { border-color:var(--accent); }
  #qsheet .qs-opt input { margin:2px 0 0; accent-color:var(--accent); flex:none; }
  #qsheet .qs-opt .l { display:flex; flex-direction:column; gap:2px; min-width:0; }
  #qsheet .qs-opt .d { font-size:12px; color:var(--muted); }
  #qsheet textarea, #qsheet input.qs-in { width:100%; box-sizing:border-box; background:var(--card); color:var(--text); border:1px solid var(--line); border-radius:12px; padding:10px 12px; font:inherit; outline:none; resize:none; }
  #qsheet textarea:focus, #qsheet input.qs-in:focus { border-color:var(--accent); }
  #qsheet .qs-acts { display:flex; gap:10px; justify-content:flex-end; padding-top:12px; }
  #qsheet button { border:0; border-radius:12px; padding:10px 18px; font:inherit; font-weight:600; }
  #qsheet .qs-no { background:transparent; color:var(--muted); }
  #qsheet .qs-ok { background:var(--accent); color:var(--on-accent); }
  #qsheet button:disabled { opacity:.45; }
  #qsheet .qs-sec { position:relative; }
  #qsheet .qs-sec input.qs-in { padding-right:44px; }
  #qsheet .qs-sec .qs-eye { position:absolute; right:4px; top:50%; transform:translateY(-50%); background:transparent; color:var(--muted); padding:8px; border-radius:10px; display:flex; }
  #qsheet .qs-sec .qs-eye.on { color:var(--accent); }
  #qsheet .qs-eye svg { width:20px; height:20px; }
  #qsheet .qs-err { color:var(--danger); font-size:13px; }
  #qpill { position:fixed; right:14px; bottom:calc(16px + var(--safe-bottom, 0px) + var(--ime, 0px)); z-index:var(--z-sheet, 50); pointer-events:auto; background:var(--accent); color:var(--on-accent); border-radius:999px; padding:8px 14px; font-size:13px; font-weight:600; box-shadow:0 4px 14px rgba(0,0,0,.45); }
  `;

  const pending = new Map(); // id -> record, insertion order = arrival
  let sheet = null, pill = null, shownId = null, tucked = false, popBack = null, expiry = 0, still = false;

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  // Builds older than bridge protocol 1 report no capabilities; keep their old behaviour.
  function can(cap) {
    const st = E.call("state") || {};
    return !Array.isArray(st.capabilities) || st.capabilities.includes(cap);
  }

  function add(rec) {
    if (!rec || !rec.id || rec.status && rec.status !== "pending") return;
    if (!Array.isArray(rec.questions) || !rec.questions.length) return;
    if (rec.expiresAtMs && rec.expiresAtMs <= Date.now()) return;
    if (!pending.has(rec.id)) tucked = false;
    pending.set(rec.id, rec);
    sync();
  }

  function drop(id) {
    if (!pending.delete(id)) return;
    sync();
  }

  function sweep() {
    const now = Date.now();
    for (const [id, r] of pending) if (r.expiresAtMs && r.expiresAtMs <= now) pending.delete(id);
  }

  // Show the oldest pending record (or the pill when tucked away), keeping a shown card in place.
  function sync() {
    sweep();
    const next = pending.keys().next().value || null;
    if (!next || tucked) hideSheet();
    if (next && !tucked && shownId !== next) showSheet(pending.get(next));
    showPill(!!next && tucked);
    clearTimeout(expiry);
    const soon = Math.min(...[...pending.values()].map((r) => r.expiresAtMs || Infinity));
    if (soon !== Infinity) expiry = setTimeout(sync, Math.max(0, soon - Date.now()) + 50);
  }

  function showPill(on) {
    if (on && !pill) {
      pill = el("button", "", "Question");
      pill.id = "qpill";
      pill.addEventListener("click", () => { tucked = false; sync(); });
      P.node(pill);
      if (!still) E.motion.enter(pill, "pop");
    } else if (!on && pill) {
      E.motion.exit(pill, "pop");
      pill = null;
    }
  }

  function hideSheet() {
    if (!sheet) return;
    E.motion.exit(sheet, "sheet");
    sheet = null; shownId = null;
    if (popBack) { popBack(); popBack = null; }
  }

  const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-2.9 3.8M6.6 6.6C3.7 8.5 2 12 2 12s3.6 7 10 7c1.9 0 3.6-.6 5-1.5M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18"/></svg>';

  // A masked input with an eye toggle that shows what was typed. The toggle keeps focus (and the
  // keyboard) on the input.
  function reveal(inp) {
    const wrap = el("div", "qs-sec");
    const eye = el("button", "qs-eye");
    eye.type = "button";
    const sync = () => {
      const shown = inp.type === "text";
      eye.innerHTML = shown ? EYE_OFF : EYE;
      eye.classList.toggle("on", shown);
      eye.setAttribute("aria-label", shown ? "Hide" : "Show");
    };
    eye.addEventListener("pointerdown", (e) => e.preventDefault());
    eye.addEventListener("click", () => {
      const a = inp.selectionStart, b = inp.selectionEnd;
      inp.type = inp.type === "password" ? "text" : "password";
      sync();
      try { inp.setSelectionRange(a, b); } catch (_) {}
    });
    sync();
    wrap.append(inp, eye);
    return wrap;
  }

  // One question's controls. Returns read(): the answer list, or null when it isn't filled in.
  function field(q, secret) {
    const box = el("div", "qs-q");
    const head = el("div", "qs-head");
    if (q.header) head.appendChild(el("span", "qs-chip", q.header));
    box.appendChild(head);
    box.appendChild(el("div", "qs-text", q.question || ""));
    if (q.url) {
      const a = el("a", "qs-link", q.url);
      a.href = q.url;
      a.addEventListener("click", (e) => { e.preventDefault(); E.links.open(q.url); });
      box.appendChild(a);
    }
    const store = q.secretStore;
    if (store) {
      const bits = [store.name];
      if (store.reason) bits.push(store.reason);
      if (Array.isArray(store.allowedHosts) && store.allowedHosts.length) bits.push(store.allowedHosts.join(", "));
      box.appendChild(el("div", "qs-meta", bits.join(" · ")));
    }

    const opts = Array.isArray(q.options) ? q.options : [];
    const defaults = !secret && Array.isArray(q.defaultAnswers) ? q.defaultAnswers : [];
    const picks = [];
    const name = "q" + Math.random().toString(36).slice(2);
    for (const o of opts) {
      const value = o.value != null ? String(o.value) : o.label;
      const row = el("label", "qs-opt");
      const inp = el("input");
      inp.type = q.multiSelect ? "checkbox" : "radio";
      inp.name = name;
      inp.checked = defaults.includes(value);
      const l = el("div", "l");
      l.appendChild(el("span", "", o.label));
      if (o.description) l.appendChild(el("span", "d", o.description));
      row.append(inp, l);
      row.classList.toggle("on", inp.checked);
      box.appendChild(row);
      picks.push({ inp, row, value });
    }

    let text = null;
    if (!opts.length || q.isOther) {
      if (secret) {
        text = el("input", "qs-in");
        text.type = "password";
        text.autocomplete = "off";
        text.spellcheck = false;
      } else {
        text = el("textarea");
        text.rows = q.answerFormat === "lines" ? 4 : 2;
        const known = new Set(picks.map((p) => p.value));
        const free = defaults.filter((d) => !known.has(d));
        if (free.length) text.value = free.join(q.answerFormat === "lines" ? "\n" : "");
      }
      if (opts.length) text.placeholder = "Other";
      box.appendChild(secret ? reveal(text) : text);
    }

    function read() {
      const out = picks.filter((p) => p.inp.checked).map((p) => p.value);
      if (text) {
        const raw = text.value;
        // Secrets and form answers go as typed; everything else is trimmed.
        const keep = secret || q.presentation === "form";
        const parts = q.answerFormat === "lines" ? raw.split(/\r?\n/) : [raw];
        for (const p of parts) {
          const v = keep ? p : p.trim();
          if (v) out.push(v);
        }
      }
      if (secret) return out.length === 1 ? out : null;
      return out.length || q.allowEmpty ? out : null;
    }

    const changed = () => { for (const p of picks) p.row.classList.toggle("on", p.inp.checked); box.dispatchEvent(new Event("qchange", { bubbles: true })); };
    box.addEventListener("change", changed);
    box.addEventListener("input", changed);
    return { box, read, focus: () => text && !picks.length && text.focus() };
  }

  function showSheet(rec) {
    hideSheet();
    ensureStyle();
    shownId = rec.id;
    sheet = el("div");
    sheet.id = "qsheet";
    sheet.setAttribute("data-key", rec.id); // the shell's chat inspect refuses another gateway's
    const body = el("div", "qs-body");
    const blocked = rec.questions.some((q) => q.secretStore) && !can("secretStore");
    const fields = blocked ? [] : rec.questions.map((q) => ({ q, f: field(q, !!q.isSecret) }));
    if (blocked) {
      const q = rec.questions[0];
      const box = el("div", "qs-q");
      const head = el("div", "qs-head");
      if (q.header) head.appendChild(el("span", "qs-chip", q.header));
      box.append(head, el("div", "qs-text", q.question || ""), el("div", "qs-meta", "This device can't store secrets. Enter it on a full operator client."));
      body.appendChild(box);
    }
    for (const { f } of fields) body.appendChild(f.box);
    if (pending.size > 1) {
      const head = body.querySelector(".qs-head");
      if (head) head.appendChild(el("span", "qs-count", "1/" + pending.size));
    }
    const err = el("div", "qs-err");
    err.hidden = true;
    const acts = el("div", "qs-acts");
    const no = el("button", "qs-no", "Cancel");
    const ok = el("button", "qs-ok", "Send");
    acts.append(no, ok);
    sheet.append(body, err, acts);

    const answers = () => {
      const out = {};
      for (const { q, f } of fields) {
        const v = f.read();
        if (!v) return null;
        out[q.questionId] = v;
      }
      return out;
    };
    const refresh = () => { ok.disabled = blocked || !answers(); };
    sheet.addEventListener("qchange", refresh);
    refresh();

    const id = rec.id;
    const send = (args) => {
      ok.disabled = no.disabled = true;
      err.hidden = true;
      E.rpc("answerQuestion", Object.assign({ id }, args)).then(() => drop(id), (e) => {
        if (shownId !== id) return;
        err.textContent = String((e && e.message) || e);
        err.hidden = false;
        no.disabled = false;
        refresh();
      });
    };
    ok.addEventListener("click", () => { const a = answers(); if (a) send({ answers: a }); });
    no.addEventListener("click", () => send({ cancel: true }));

    P.node(sheet);
    if (!still) { E.motion.enter(sheet, "sheet"); E.call("haptic", { kind: "tap" }); }
    popBack = P.pushBack((probe) => { if (!probe) { tucked = true; sync(); } return true; });
    const first = fields[0] && fields[0].f;
    if (blocked) ok.hidden = true;
    else if (first && rec.questions.some((q) => q.isSecret)) first.focus();
  }

  let styled = false;
  function ensureStyle() {
    if (styled) return;
    styled = true;
    P.style(css);
  }

  function fetchPending() {
    E.rpc("questions").then((p) => {
      const list = (p && p.questions) || [];
      const live = new Set(list.map((r) => r.id));
      // Anything resolved while we weren't listening is gone from the list.
      for (const id of [...pending.keys()]) if (!live.has(id)) pending.delete(id);
      for (const r of list) add(r);
      sync();
    }, () => {});
  }

  // A package update hands the open questions to the new version, which shows them as they were
  // (anything typed is not carried: it may be a secret).
  P.keep("questions", () => ({ records: [...pending.values()], tucked }));
  P.onStop(() => clearTimeout(expiry));

  P.ready(() => {
    P.on("question.requested", add);
    P.on("question.resolved", (p) => p && drop(p.id));
    P.on("status", (p) => { if (p && p.state === "connected") fetchPending(); });
    const kept = P.kept("questions");
    if (kept) {
      for (const r of kept.records || []) pending.set(r.id, r);
      tucked = !!kept.tucked;
      still = true;
      sync();
      still = false;
    }
    fetchPending();
  });
})();
