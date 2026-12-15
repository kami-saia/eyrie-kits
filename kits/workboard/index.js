/*
 * Workboard package (`workboard` module): live board of the agent's sessions plus the cards that
 * need the person. Read-only and self-maintaining: the harness places sessions into columns and
 * agents write the cards, so nothing here needs the person to act for it to stay current.
 *
 * props: { sessionsBoard? = "sessions", cardsBoard? = "ledger", title? = "Workboard", refreshSec? = 60,
 *          needsLabel? = "needs-user" }
 * Boards on a secondary gateway: "@<gatewayId>/ledger", "@<gatewayId>/sessions".
 * module.send: { refresh: true } re-reads both boards now.
 * Taps: a session tile or a card linked to a session opens that session's chat head.
 * Reply: a card linked to a session has a Reply button; the text goes to that session as a reply
 * to the card's source message (`src:` id), prefixed with the card title so the session knows which.
 * Needs bridge capability `boards` (protocol 4); without it the module says so and stays quiet.
 * Runs framed (manifest `uses`): boards and sends reach only its own gateway, bare ids included.
 *
 * Card conventions (written by the agent side): status `blocked` + label `needsLabel` = waiting
 * on the person; `todo` = open; label `session:<name>` and the full session key on the first line
 * of `notes` link it to a session.
 */
(function () {
  const E = window.eyrie;
  const CSS = `
    :host { display:block; height:100%; container-type:size; }
    .root { display:flex; flex-direction:column; height:100%; box-sizing:border-box; padding:12px 12px 0 calc(12px + var(--lip-side, 0px)); gap:10px;
            color:var(--text); background:var(--bg); font:15px/1.4 system-ui; overflow:hidden; }
    /* The lip hangs at the top center (portrait): the header splits around a gap it can sit in. */
    .top { flex:none; display:grid; grid-template-columns:minmax(0,1fr) 64px minmax(0,1fr); align-items:center; gap:4px; }
    .top .l { min-width:0; } .top .r { min-width:0; display:flex; justify-content:flex-end; align-items:center; gap:8px; }
    .root.short .top { grid-template-columns:minmax(0,1fr) auto; } .root.short .top .gap { display:none; }
    h1 { margin:0; font-size:18px; font-weight:650; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .sub { color:var(--muted); font-size:12px; }
    .rf { flex:none; min-height:34px; padding:0 12px; border-radius:17px; border:1px solid var(--line); background:var(--panel); color:var(--text); font:inherit; font-size:13px; }
    .body { flex:1; min-height:0; overflow:auto; display:flex; flex-direction:column; gap:14px; padding-bottom:16px; }
    .sec h2 { margin:0 0 6px; font-size:12px; font-weight:600; letter-spacing:.05em; text-transform:uppercase; color:var(--muted); display:flex; gap:6px; align-items:center; }
    .sec h2 .n { color:var(--text); }
    .dot { width:8px; height:8px; border-radius:50%; background:var(--muted); flex:none; }
    .grid { display:grid; gap:8px; grid-template-columns:1fr; }
    .card { border:1px solid var(--line); border-radius:12px; background:var(--panel); padding:10px 12px; min-height:28px; }
    .card.tap:active { background:var(--bot); }
    .card.need { border-color:var(--accent); }
    .row { display:flex; gap:8px; align-items:flex-start; }
    .t { flex:1; min-width:0; font-weight:550; overflow-wrap:anywhere; }
    .who { flex:none; font-size:11px; padding:2px 7px; border-radius:9px; border:1px solid var(--line); color:var(--muted); white-space:nowrap; }
    .p { margin-top:4px; font-size:13px; color:var(--muted); display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; overflow-wrap:anywhere; }
    .p.full { display:block; -webkit-line-clamp:unset; white-space:pre-line; color:var(--text); opacity:.86; }
    .acts { display:flex; gap:8px; flex-wrap:wrap; margin-top:6px; }
    .acts .rb { margin-top:0; }
    .age { font-size:11px; color:var(--muted); margin-top:4px; }
    .run { color:var(--accent); }
    .quiet details summary { list-style:none; color:var(--muted); font-size:13px; min-height:36px; display:flex; align-items:center; cursor:pointer; }
    .quiet details summary::-webkit-details-marker { display:none; }
    .empty, .off { color:var(--muted); text-align:center; padding:24px; }
    .rb { margin-top:6px; min-height:32px; padding:0 12px; border-radius:16px; border:1px solid var(--line); background:transparent; color:var(--accent); font:inherit; font-size:13px; }
    .rf2 { margin-top:8px; display:flex; flex-direction:column; gap:6px; }
    .rf2 textarea { box-sizing:border-box; width:100%; min-height:64px; resize:vertical; padding:8px 10px; border-radius:10px; border:1px solid var(--line); background:var(--sunk); color:var(--text); font:inherit; }
    .rf2 .act { display:flex; gap:8px; justify-content:flex-end; align-items:center; }
    .rf2 .act .st { flex:1; font-size:12px; color:var(--muted); }
    .rf2 .act .st.err { color:var(--danger); }
    .rf2 button { min-height:34px; padding:0 14px; border-radius:17px; border:1px solid var(--line); background:var(--panel); color:var(--text); font:inherit; font-size:13px; }
    .rf2 button.go { background:var(--accent); color:var(--on-accent); border-color:var(--accent); }
    .rf2 button:disabled { opacity:.5; }
    .root.wide .grid { grid-template-columns:1fr 1fr; }
    .root.short .grid { grid-template-columns:1fr 1fr; }
  `;
  const COLORS = { yellow: "#e0b341", red: "#e05d5d", blue: "#5b9bf0", purple: "#a77bf0", green: "#4fbf7f", gray: "var(--muted)" };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
  const can = (cap) => { const st = E.call("state") || {}; return Array.isArray(st.capabilities) && st.capabilities.includes(cap); };
  function ago(ts) {
    if (!ts) return "";
    const m = Math.round((Date.now() - ts) / 60000);
    return m < 1 ? "now" : m < 60 ? m + "m" : m < 1440 ? Math.round(m / 60) + "h" : Math.round(m / 1440) + "d";
  }
  // Short name for a session key: the label if any, else the tail of the key.
  const shortKey = (k) => String(k || "").split(":").slice(2).join(":").replace(/^dashboard:/, "").slice(0, 24);
  // The card's chat: tenant (owner session key) + sourceUrl (message id) are the link.
  // Legacy cards: session key on the first line of notes, `src: <id> @<ts>` line.
  function cardSession(c, names) {
    const first = String(c.notes || "").split("\n")[0].trim();
    const m = first.match(/agent:[A-Za-z0-9_.:-]+/);
    const lbl = (c.labels || []).find((l) => /^session:/.test(l));
    const key = (typeof c.tenant === "string" && c.tenant) || (m ? m[0] : null);
    const sm = String(c.notes || "").match(/^src:\s*(\S+)(?:\s*@\s*(\S+))?\s*$/m);
    let src = sm ? { id: sm[1] !== "-" ? sm[1] : null, ts: sm[2] ? Date.parse(sm[2]) || 0 : 0 } : null;
    if (typeof c.sourceUrl === "string" && c.sourceUrl && !/^https?:/.test(c.sourceUrl)) src = { id: c.sourceUrl, ts: (src && src.ts) || 0 };
    const name = lbl ? lbl.slice(8) : key ? (names && names[key]) || shortKey(key) : null;
    return { key, name, src, legacyKey: !!m };
  }
  // Helper runs (subagents, the inner-voice reviewer) are not work items.
  const isHelper = (k) => /:subagent:/.test(k || "") || /^agent:inner-voice:/.test(k || "");

  class Workboard extends E.Module {
    // The header leaves its top center free (portrait); the lip may only sit there.
    get topbar() { return { mode: "lip", align: "center", aligns: ["center"] }; }
    connectedCallback() {
      if (this._built) return;
      this._built = true;
      const root = this.shadowRoot || this.attachShadow({ mode: "open" });
      root.innerHTML = `<style>${CSS}</style><div class="root"><div class="top"><div class="l"><h1></h1></div><span class="gap"></span><div class="r"><span class="sub"></span><button class="rf">Refresh</button></div></div><div class="body"></div></div>`;
      this.$ = { root: root.querySelector(".root"), h1: root.querySelector("h1"), sub: root.querySelector(".sub"), body: root.querySelector(".body") };
      root.querySelector(".rf").addEventListener("click", () => { this.eyrie.haptic("tap"); this.load(); });
      this.drafts = {};
      this.expanded = new Set();
      this.$.body.addEventListener("input", (e) => { const t = e.target.closest("textarea[data-card]"); if (t) this.drafts[t.dataset.card] = t.value; });
      this.$.body.addEventListener("click", (e) => {
        const ex = e.target.closest("[data-expand]");
        if (ex) { e.stopPropagation(); this.eyrie.haptic("tap"); const id = ex.dataset.expand; if (this.expanded.has(id)) this.expanded.delete(id); else this.expanded.add(id); this.render(); return; }
        const rb = e.target.closest("[data-act]");
        if (rb) { e.stopPropagation(); this.eyrie.haptic("tap"); this.replyAct(rb.dataset.act, rb.dataset.card); return; }
        if (e.target.closest(".rf2")) return;
        const el = e.target.closest("[data-key]");
        if (!el || !el.dataset.key) return;
        this.eyrie.haptic("tap");
        const at = el.dataset.src || el.dataset.ts ? { id: el.dataset.src || null, ts: +el.dataset.ts || 0 } : null;
        if (E.heads && E.heads.launch) E.heads.launch(el.dataset.key, el.dataset.title || undefined, at ? { at } : undefined);
      });
      this._ro = new ResizeObserver(() => this.layout());
      this._ro.observe(this);
      this.layout();
      this.render();
      this.load();
      this.arm();
    }
    get p() { return this.props || {}; }
    arm() {
      clearInterval(this._iv);
      const sec = Math.max(15, +this.p.refreshSec || 60);
      this._iv = setInterval(() => { if (!document.hidden) this.load(); }, sec * 1000);
    }
    layout() {
      const r = this.getBoundingClientRect();
      if (!r.width || !r.height) return;
      this.$.root.classList.toggle("short", r.height < 450 && r.width > r.height);
      this.$.root.classList.toggle("wide", r.width >= 840);
    }
    load() {
      if (!can("boards")) { this.off = true; this.render(); return; }
      this.off = false;
      const seq = (this._seq = (this._seq || 0) + 1);
      const sb = this.p.sessionsBoard || "sessions", cb = this.p.cardsBoard || "ledger";
      Promise.allSettled([E.rpc("sessionsBoard", { boardId: sb }), E.rpc("boardCards", { boardId: cb })]).then(([s, c]) => {
        if (seq !== this._seq) return;
        this.board = s.status === "fulfilled" ? s.value : null;
        this.cards = c.status === "fulfilled" ? (c.value && c.value.cards) || [] : null;
        this.err = [s, c].filter((r) => r.status === "rejected").map((r) => String(r.reason && r.reason.message || r.reason)).join("; ");
        this.at = Date.now();
        if (this.replying) { this._stale = true; this.$.sub.textContent = "updated " + new Date(this.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); return; }
        this.render();
      });
    }
    cardHtml(c, need) {
      const s = cardSession(c, this.names());
      const noteLines = String(c.notes || "").split("\n").slice(s.legacyKey ? 1 : 0).filter((l) => !/^src:/.test(l.trim())).map((l) => l.trim()).filter(Boolean);
      const noteFull = noteLines.join("\n");
      const noteShort = noteLines.join(" ");
      const longNote = noteLines.length > 1 || noteShort.length > 100;
      const isOpen = this.expanded && this.expanded.has(c.id);
      const src = s.src ? ` data-src="${esc(s.src.id || "")}" data-ts="${s.src.ts || ""}"` : "";
      const id = esc(c.id);
      let reply = "";
      const moreBtn = longNote ? `<button class="rb" data-expand="${id}">${isOpen ? "Less" : "Details"}</button>` : "";
      if (s.key && this.replying === c.id) {
        const st = this.replyState || {};
        reply = `${moreBtn ? `<div class="acts">${moreBtn}</div>` : ""}<div class="rf2"><textarea data-card="${id}" placeholder="Reply to ${esc(s.name || "session")}…"${st.busy ? " disabled" : ""}>${esc(this.drafts[c.id] || "")}</textarea>
          <div class="act"><span class="st${st.err ? " err" : ""}">${esc(st.err || (st.busy ? "Sending…" : ""))}</span>
          <button data-act="cancel" data-card="${id}">Cancel</button><button class="go" data-act="send" data-card="${id}"${st.busy ? " disabled" : ""}>Send</button></div></div>`;
      } else if (s.key || moreBtn) {
        const rBtn = s.key ? `<button class="rb" data-act="open" data-card="${id}">${this.sent && this.sent[c.id] ? "Sent · reply again" : "Reply"}</button>` : "";
        reply = `<div class="acts">${moreBtn}${rBtn}</div>`;
      }
      return `<div class="card${need ? " need" : ""}${s.key ? " tap" : ""}" ${s.key ? `data-key="${esc(s.key)}" data-title="${esc(s.name || "")}"${src}` : ""}>
        <div class="row"><div class="t">${esc(c.title)}</div>${s.name ? `<span class="who">${esc(s.name)}</span>` : ""}</div>
        ${noteShort ? `<div class="p${isOpen ? " full" : ""}"${longNote ? ` data-expand="${id}"` : ""}>${esc(isOpen ? noteFull : noteShort)}</div>` : ""}<div class="age">${esc(ago(c.updatedAt))}</div>${reply}</div>`;
    }
    replyAct(act, id) {
      const c = (this.cards || []).find((x) => x.id === id);
      if (act === "cancel") { this.replying = null; this.replyState = null; this.render(); if (this._stale) { this._stale = false; this.load(); } return; }
      if (act === "open") { this.replying = id; this.replyState = null; this.render(); this.focusReply(); return; }
      if (act !== "send" || !c) return;
      const s = cardSession(c, this.names());
      const text = String(this.drafts[id] || "").trim();
      if (!s.key || !text) { this.replyState = { err: "Write something first." }; this.render(); return; }
      this.replyState = { busy: true }; this.render();
      const body = `Re: card "${c.title}" (${String(c.id).slice(0, 8)})\n${text}`;
      const args = { text: body, sessionKey: s.key, replyToId: s.src && s.src.id || undefined };
      // The primary session is answered synchronously by the bridge (no rpc.result), so call it directly.
      const primary = !E.framed && s.key === ((E.call("state") || {}).sessionKey || "");
      const send = primary
        ? new Promise((ok, no) => { const r = E.call("sendChat", args); r && r.ok !== false ? ok() : no(new Error((r && r.error) || "offline")); })
        : E.rpc("sendChat", args, 30000);
      send.then(() => {
        delete this.drafts[id];
        (this.sent = this.sent || {})[id] = Date.now();
        this.replying = null; this.replyState = null;
        this.eyrie.haptic("tap");
        this.render();
        if (this._stale) { this._stale = false; this.load(); }
      }, (e) => { this.replyState = { err: (e && e.message) || "Send failed" }; this.render(); this.focusReply(); });
    }
    // Session key -> label from the sessions board, to name a card's owner.
    names() {
      const out = {};
      for (const s of (this.board && this.board.sessions) || []) if (s.key && s.label) out[s.key] = s.label;
      return out;
    }
    focusReply() {
      const t = this.shadowRoot && this.shadowRoot.querySelector(".rf2 textarea");
      if (t && !t.disabled) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
    }
    sessionHtml(s) {
      const title = s.label || shortKey(s.key);
      return `<div class="card tap" data-key="${esc(s.key)}" data-title="${esc(title)}">
        <div class="row"><div class="t">${esc(title)}</div><span class="who${s.run === "active" ? " run" : ""}">${s.run === "active" ? "running" : esc(ago(s.lastActivityAt))}</span></div>
        ${s.preview ? `<div class="p">${esc(s.preview)}</div>` : ""}</div>`;
    }
    render() {
      if (!this.$) return;
      try {
        this.$.h1.textContent = this.p.title || "Workboard";
        this.$.sub.textContent = this.at ? "updated " + new Date(this.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
        if (this.off) { this.$.body.innerHTML = `<div class="off">This app build or harness has no boards.</div>`; return; }
        if (!this.at) { this.$.body.innerHTML = `<div class="empty">Loading…</div>`; return; }
        const out = [];
        const cards = this.cards || [];
        // Needs you = only cards carrying needsLabel. Blocked-for-other-reasons, on-hold,
        // parked and backlog are Parked (collapsed).
        const PRIO = { urgent: 0, high: 1, normal: 2, low: 3 };
        const byRank = (a, b) => ((PRIO[a.priority] ?? 2) - (PRIO[b.priority] ?? 2)) || ((b.updatedAt || 0) - (a.updatedAt || 0));
        const scoped = this.p.filterLabel ? cards.filter((c) => (c.labels || []).includes(this.p.filterLabel)) : cards;
        const live = scoped.filter((c) => c.status !== "done" && c.status !== "archived").sort(byRank);
        const need = live.filter((c) => (c.labels || []).includes(this.p.needsLabel || "needs-user"));
        const parked = live.filter((c) => !need.includes(c) && (c.status === "blocked" || c.status === "backlog"));
        const open = live.filter((c) => !need.includes(c) && !parked.includes(c));
        const secNeed = `<section class="sec"><h2><span class="dot" style="background:${COLORS.yellow}"></span>${esc(this.p.needsTitle || "Needs you")} <span class="n">${need.length}</span></h2>${
          need.length ? `<div class="grid">${need.map((c) => this.cardHtml(c, true)).join("")}</div>` : `<div class="empty">Nothing waiting on you.</div>`}</section>`;
        const secOpen = open.length ? `<section class="sec"><h2><span class="dot" style="background:${COLORS.blue}"></span>${esc(this.p.openTitle || "Open")} <span class="n">${open.length}</span></h2><div class="grid">${open.map((c) => this.cardHtml(c)).join("")}</div></section>` : "";
        if (this.p.openFirst) { if (secOpen) out.push(secOpen); out.push(secNeed); } else { out.push(secNeed); if (secOpen) out.push(secOpen); }
        if (parked.length) out.push(`<section class="sec quiet"><details><summary><h2><span class="dot" style="background:var(--muted)"></span>Parked <span class="n">${parked.length}</span></h2></summary><div class="grid">${parked.map((c) => this.cardHtml(c)).join("")}</div></details></section>`);
        const b = this.p.hideSessions ? null : this.board;
        if (b) {
          const sessions = (b.sessions || []).filter((s) => !isHelper(s.key)).sort((x, y) => (y.lastActivityAt || 0) - (x.lastActivityAt || 0));
          for (const col of b.columns || []) {
            if (col.id === "working" || /^working$/i.test(col.label || "")) continue; // live activity already shows in the session list
            const rows = sessions.filter((s) => s.columnId === col.id);
            if (!rows.length) continue;
            const head = `<h2><span class="dot" style="background:${COLORS[col.color] || "var(--muted)"}"></span>${esc(col.label)} <span class="n">${rows.length}</span></h2>`;
            const grid = `<div class="grid">${rows.map((s) => this.sessionHtml(s)).join("")}</div>`;
            out.push(col.id === "done"
              ? `<section class="sec quiet"><details><summary>${head}</summary>${grid}</details></section>`
              : `<section class="sec">${head}${grid}</section>`);
          }
        }
        if (this.err) out.push(`<div class="empty">${esc(this.err)}</div>`);
        this.$.body.innerHTML = out.join("");
        // module.inspect lists [tabindex] elements with their text: section headers read "Needs you 3", "Open 5", ….
        this.$.body.querySelectorAll("h2").forEach((h) => h.setAttribute("tabindex", "-1"));
      } catch (e) {
        E.log("error", "workboard render: " + e);
      }
    }
    onMessage(msg) {
      if (!msg) return;
      if (msg.patch) { this.props = Object.assign({}, this.props, msg.patch); this.arm(); }
      this.load();
    }
    onUnmount() {
      clearInterval(this._iv);
      if (this._ro) this._ro.disconnect();
      this._built = false;
      if (this.shadowRoot) this.shadowRoot.innerHTML = "";
    }
  }
  eyrie.define("workboard", Workboard);
})();
