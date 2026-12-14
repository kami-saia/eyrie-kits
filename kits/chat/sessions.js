/*
 * SessionList: the searchable session picker behind the sessions menu (opened from the top
 * bar). Rows show running / unread dots and a bubble dot on the right: a checkbox for the
 * session's chat head (lit while it has one; tapping toggles it and keeps the list open).
 * Spawned subagents nest under their parent, folded by default behind a count pill.
 * Swipe a row right to delete it (and its subagents); the primary session can't go, so on it a
 * swipe deletes only its subagents. Long-press a row to rename it in place.
 *
 *   const sl = new E.SessionList(host, { onPick(key, title), onPop(key, title) -> bool,
 *                                        popped: (key) => bool, onDeleted(key),
 *                                        onRenamed(key, title), current: () => key,
 *                                        onCloseAll(), anyOpen: () => bool });
 * onSettings(native): the gear left of the search (native=true on long-press). Without it the
 * gear opens the `settings` service, else the native connection screen.
 * Agents: with more than one agent behind the harness (capability `agents`), a row of avatars
 * sits below the search. Tapping one picks it (E.Who.select): the list shows only that agent's
 * sessions and the top bar takes its picture. Tapping the picked one again opens its main session
 * via onPick(agent.sessionKey, name). Hidden for one agent, and then nothing is filtered.
 * Multiple paired gateways share the row: their opaque agent/session IDs pass through unchanged.
 * Gateway chips distinguish them; offline agents stay pickable for cached history.
 * With onCloseAll, a button beside the search dismisses every bubble; it shows while anyOpen().
 *   sl.load();       // (re)query; call when shown
 *   sl.focus();      // focus the search box
 *   sl.destroy();
 */
(function () {
  "use strict";
  const E = window.eyrie;
  const P = E.pkg();
  const css = `
  .sl { display:flex; flex-direction:column; min-height:0; }
  .sl .top { display:flex; align-items:center; gap:4px; padding-right:6px; flex:none; }
  .sl .top .search { flex:1; min-width:0; }
  .sl .clr { width:38px; height:38px; border:0; border-radius:50%; background:none; color:var(--muted); display:flex; align-items:center; justify-content:center; padding:0; flex:none; }
  .sl .clr:active, .sl .gear:active { background:var(--card); }
  .sl .gear { width:38px; height:38px; margin-left:6px; border:0; border-radius:50%; background:none; color:var(--muted); display:flex; align-items:center; justify-content:center; padding:0; flex:none; }
  .sl .gear svg { width:22px; height:22px; }
  .sl .gear + .search { margin-left:2px; }
  .sl .clr[hidden] { display:none; }
  .sl .clr svg { width:22px; height:22px; }
  .sl .search { margin:8px 10px; background:var(--card); color:var(--text); border:1px solid var(--line); border-radius:18px; padding:8px 14px; font:inherit; outline:none; flex:none; }
  .sl .rows { transition:opacity .16s ease; }
  .sl .rows.dim { opacity:.35; pointer-events:none; }
  @keyframes slIn { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:none; } }
  @keyframes slInDim { from { opacity:.35; transform:translateY(4px); } to { opacity:1; transform:none; } }
  .sl .ag:active .av { transform:scale(.92); }
  .sl .ag.cur .av { transform:scale(1.06); }
  .sl .rows { overflow-y:auto; overscroll-behavior:contain; padding-bottom:6px; min-height:0; }
  .sl .srow { display:flex; align-items:center; gap:10px; padding:9px 12px 9px 14px; user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; }
  .sl .srow .ren { user-select:text; -webkit-user-select:text; }
  .sl .srow:active { background:var(--card); }
  .sl .srow.cur { background:var(--card); }
  .sl .av { width:34px; height:34px; border-radius:50%; flex:none; display:flex; align-items:center; justify-content:center; font-weight:700; color:var(--on-accent); background:radial-gradient(circle at 40% 35%, var(--accent), var(--accent-deep)); position:relative; }
  .sl .av.run::after { content:""; position:absolute; right:-1px; bottom:-1px; width:11px; height:11px; border-radius:50%; background:var(--accent); border:2px solid var(--panel); animation:slPulse 1.2s infinite; }
  .sl .av.unread::before { content:""; position:absolute; right:-1px; top:-1px; width:10px; height:10px; border-radius:50%; background:var(--warn, #FFB300); border:2px solid var(--panel); }
  .sl .av.img { background:var(--card) center/cover no-repeat; }
  .sl .srow.kid { padding-left:calc(14px + var(--d, 1) * 22px); }
  .sl .srow.kid .av { width:28px; height:28px; font-size:13px; }
  .sl .srow.kid .t::before { content:"↳ "; color:var(--muted); }
  .sl .tx { flex:1; min-width:0; }
  .sl .t { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .sl .p { color:var(--muted); font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .sl .pop { width:36px; height:36px; border:0; padding:0; background:none; border-radius:50%; display:flex; align-items:center; justify-content:center; flex:none; }
  .sl .pop:active { background:var(--card); }
  .sl .pop::after { content:""; width:12px; height:12px; border-radius:50%; box-sizing:border-box; border:2px solid var(--muted); transition:background-color .18s, border-color .18s, box-shadow .18s, transform .18s; }
  .sl .pop.on::after { background:var(--accent); border-color:var(--accent); box-shadow:0 0 8px color-mix(in srgb, var(--accent) 70%, transparent); transform:scale(1.1); }
  .sl .msg { color:var(--muted); padding:14px; text-align:center; }
  .sl .srow.held { background:var(--card); }
  .sl .fold { display:flex; align-items:center; gap:3px; flex:none; height:26px; padding:0 8px 0 9px; border-radius:13px; border:1px solid var(--line); background:transparent; color:var(--muted); font:inherit; font-size:12px; }
  .sl .fold:active { background:var(--card); }
  .sl .fold svg { width:14px; height:14px; transition:transform .2s; }
  .sl .fold.open svg { transform:rotate(90deg); }
  .sl .fold.run { color:var(--accent); border-color:var(--accent); }
  .sl .ren { flex:1; min-width:0; background:var(--card); color:var(--text); border:1px solid var(--accent); border-radius:10px; padding:6px 10px; font:inherit; outline:none; }
  .sl .agents { display:flex; gap:12px; overflow-x:auto; padding:4px 14px 8px; flex:none; scrollbar-width:none; }
  .sl .agents::-webkit-scrollbar { display:none; }
  .sl .agents[hidden] { display:none; }
  .sl .ag { display:flex; flex-direction:column; align-items:center; gap:4px; width:56px; flex:none; background:none; border:0; padding:0; color:var(--muted); font:inherit; font-size:11px; }
  /* The ring is a transparent border: clip the picture to the padding box so it stays a circle
     (cover sizes it to the padding box; painting it under the ring squares off its sides). */
  .sl .ag .av { width:44px; height:44px; font-size:18px; box-sizing:border-box; border:2px solid transparent; background-clip:padding-box; }
  .sl .ag.cur .av { border-color:var(--accent); }
  .sl .ag.cur { color:var(--text); }
  .sl .ag span { max-width:56px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .sl .ag:active .av { opacity:.7; }
  .sl .ag .av { transition:border-color var(--dur-fast, 160ms) var(--ease, ease), transform var(--dur-fast, 160ms) var(--ease, ease), filter var(--dur-fast, 160ms) var(--ease, ease), opacity var(--dur-fast, 160ms) var(--ease, ease); }
  .sl .ag.offline .av { filter:grayscale(1); opacity:.45; }
  .sl .ag.offline { color:var(--muted); }
  .sl .ag .gateway { box-sizing:border-box; max-width:64px; padding:1px 5px; border:1px solid var(--line); border-radius:8px; color:var(--muted); font-size:9px; line-height:13px; }
  @keyframes slPulse { 50% { opacity:.35; } }
  `;
  const ICON_GEAR = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.48.48 0 0 0-.48-.41h-3.84a.47.47 0 0 0-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.48.48 0 0 0-.59.22L2.74 8.87a.47.47 0 0 0 .12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.49.49 0 0 0-.12-.61l-2.01-1.58zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2z"/></svg>';
  const ICON_FOLD = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 6l6 6-6 6z"/></svg>';
  const ICON_CLEAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="9" cy="9" r="5.5"/><circle cx="15" cy="15" r="5.5" fill="var(--panel)"/><path d="M12.8 12.8l4.4 4.4M17.2 12.8l-4.4 4.4"/></svg>';
  const ICON_POP = '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="16" cy="8" r="5"/><path d="M3 13h8v8H3z" opacity=".55"/></svg>';
  let styled = false;

  function initial(t) { const m = String(t || "?").replace(/^[#@]/, "").match(/[A-Za-z0-9]/); return m ? m[0].toUpperCase() : "\u2022"; }
  function primaryTitle() {
    const st = E.call("state") || {};
    return (E.Who.agentName && E.Who.agentName()) || (st.settings && st.settings.displayName) || "Main";
  }

  class SessionList {
    constructor(host, opts) {
      if (!styled) { styled = true; P.style(css); }
      this.opts = opts || {};
      this.gen = 0;
      this.open = new Set(); // parents whose subagents are unfolded
      this.list = [];
      const root = document.createElement("div");
      root.className = "sl";
      root.innerHTML = '<div class="top"><button class="gear" aria-label="Settings">' + ICON_GEAR + '</button><input class="search" placeholder="Search sessions"><button class="clr" aria-label="Close all bubbles" hidden>' + ICON_CLEAR + '</button></div><div class="agents" hidden></div><div class="rows"></div>';
      host.appendChild(root);
      this.root = root;
      this.search = root.querySelector(".search");
      this.rows = root.querySelector(".rows");
      this.agentsEl = root.querySelector(".agents");
      this.restore();
      this.agentsEl.addEventListener("click", (e) => {
        const b = e.target.closest(".ag");
        if (!b) return;
        E.call("haptic", { kind: "tap" });
        const id = b.getAttribute("data-id");
        if (id === E.Who.selected()) { if (this.opts.onPick) this.opts.onPick(b.getAttribute("data-key"), b.getAttribute("data-name")); return; }
        E.Who.select(id);
        this.switchAgent();
      });
      this.clr = root.querySelector(".clr");
      this.clr.addEventListener("click", () => { E.call("haptic", { kind: "tap" }); if (this.opts.onCloseAll) this.opts.onCloseAll(); });
      // Gear: the settings sheet (the `settings` service); long-press, or no service, opens the
      // native connection screen, which works even when the settings package is broken.
      const gear = root.querySelector(".gear");
      let gt = null, gLong = false;
      const native = () => E.call("openSettings");
      gear.addEventListener("pointerdown", () => { gLong = false; clearTimeout(gt); gt = setTimeout(() => { gLong = true; E.call("haptic", { kind: "long" }); if (this.opts.onSettings) this.opts.onSettings(true); else native(); }, 520); });
      for (const ev of ["pointerup", "pointercancel", "pointerleave"]) gear.addEventListener(ev, () => clearTimeout(gt));
      gear.addEventListener("contextmenu", (e) => e.preventDefault());
      gear.addEventListener("click", () => {
        if (gLong) { gLong = false; return; }
        E.call("haptic", { kind: "tap" });
        if (this.opts.onSettings) { this.opts.onSettings(false); return; }
        const s = E.service && E.service("settings");
        if (s && s.open) s.open(); else native();
      });
      this.offWho = E.Who.onChange(() => { this.refilter(); this.paintAvatars(); this.paintAgents(); });
      // Connection changes can alter a badge without changing any agent IDs or pictures.
      this.offStatus = E.on("status", () => this.loadAgents());
      let t = null;
      this.search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => this.load(), 250); });
      this.rows.addEventListener("click", (e) => {
        const row = e.target.closest(".srow");
        if (this.held) {
          // Renaming: taps inside the field edit it; anywhere else commits (blur) and stops here.
          if (row && row === this.held && e.target.closest(".ren")) return;
          return;
        }
        if (!row) return;
        const key = row.getAttribute("data-key"), title = row.getAttribute("data-title");
        if (e.target.closest(".fold")) { this.toggle(key); return; }
        if (e.target.closest(".pop")) {
          if (!this.opts.onPop) return;
          const on = this.opts.onPop(key, title);
          e.target.closest(".pop").classList.toggle("on", !!on);
          this.clr.hidden = !(this.opts.onCloseAll && (!this.opts.anyOpen || this.opts.anyOpen()));
          return;
        }
        if (this.opts.onPick) this.opts.onPick(key, title);
      });

      // Swipe right deletes (Gmail-style reveal), long-press renames.
      this.offSwipe = E.Swipe.attach(this.rows, {
        row: ".srow",
        ignore: ".pop, .fold, .ren",
        can: (row) => row !== this.held && !(row.getAttribute("data-primary") === "1" && !this.descendants(row.getAttribute("data-key")).length),
        onDelete: (row) => this.swipeDelete(row),
        onHold: (row) => { if (row !== this.held) this.hold(row); },
      });
    }

    hold(row) {
      this.unhold();
      this.held = row;
      row.classList.add("held");
      row.querySelectorAll(".pop, .fold").forEach((n) => { n.style.display = "none"; });
      this.rename(row);
    }

    unhold() {
      const row = this.held;
      this.held = null;
      if (!row) return;
      row.classList.remove("held");
      row.querySelectorAll(".ren").forEach((n) => n.remove());
      const tx = row.querySelector(".tx");
      if (tx) tx.style.display = "";
      row.querySelectorAll(".pop, .fold").forEach((n) => { n.style.display = ""; });
    }

    /**
     * A row swiped past the line. Deletes its subagents (deepest first) and then the session; the
     * primary keeps itself and only loses its subagents. Resolves false to spring the row back.
     */
    swipeDelete(row) {
      const key = row.getAttribute("data-key"), kids = this.descendants(key), primary = row.getAttribute("data-primary") === "1";
      const keys = kids.slice().sort((a, b) => b._d - a._d).map((s) => s.key);
      if (!primary) keys.push(key);
      E.call("haptic", { kind: "confirm" });
      return new Promise((done) => {
        let failed = null, gone = 0;
        const next = () => {
          const k = keys.shift();
          if (!k) {
            if (failed) this.flash("Delete failed: " + failed.message);
            done(!primary && !failed);
            setTimeout(() => this.load(), primary || failed ? 0 : 220);
            return;
          }
          E.rpc("deleteSession", { sessionKey: k }, 30000)
            .then(() => { gone++; if (this.opts.onDeleted) this.opts.onDeleted(k); })
            .catch((err) => { failed = err; })
            .then(next);
        };
        next();
      });
    }

    rename(row) {
      const key = row.getAttribute("data-key");
      const tx = row.querySelector(".tx");
      const input = document.createElement("input");
      input.className = "ren";
      input.maxLength = 120;
      // Start from the name as shown, all selected: type to replace, or tap to edit it.
      const shown = row.getAttribute("data-label") || row.getAttribute("data-title") || "";
      input.value = shown;
      input.placeholder = "Name";
      tx.style.display = "none";
      row.insertBefore(input, tx);
      input.focus();
      input.select();
      let done = false;
      const commit = (save) => {
        if (done) return;
        done = true;
        const label = input.value.trim();
        // Emptied: clear a custom label (back to the default title); nothing to clear otherwise.
        if (!save || label === shown || (!label && !row.getAttribute("data-label"))) { this.unhold(); return; }
        input.disabled = true;
        E.rpc("renameSession", { sessionKey: key, label })
          .then(() => { this.unhold(); this.load(); if (this.opts.onRenamed) this.opts.onRenamed(key, label); })
          .catch((err) => { this.unhold(); this.flash("Rename failed: " + err.message); });
      };
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); commit(true); }
        else if (e.key === "Escape") commit(false);
      });
      // The finger is still down when the hold opens this. Android's own long-press then clears
      // focus natively, and the release taps the row; both blur the input and close the keyboard
      // it just raised. Until the release has settled, hand focus back and eat the release.
      let settling = true;
      const settle = (e) => {
        if (e.cancelable) e.preventDefault();
        this.rows.removeEventListener("touchend", settle, true);
        this.rows.removeEventListener("touchcancel", settle, true);
        setTimeout(() => { settling = false; }, 400);
      };
      this.rows.addEventListener("touchend", settle, true);
      this.rows.addEventListener("touchcancel", settle, true);
      setTimeout(() => { if (settling) settle({}); }, 3000);
      input.addEventListener("blur", (e) => {
        if (settling && !done && !e.relatedTarget) { queueMicrotask(() => { if (!done && input.isConnected) input.focus({ preventScroll: true }); }); return; }
        commit(true);
      });
    }

    /** Every session nested under `key`, at any depth. */
    descendants(key) {
      const out = [], i = this.list.findIndex((s) => s.key === key);
      if (i < 0) return out;
      const d = this.list[i]._d;
      for (let j = i + 1; j < this.list.length && this.list[j]._d > d; j++) out.push(this.list[j]);
      return out;
    }

    toggle(key) {
      if (this.open.has(key)) this.open.delete(key); else this.open.add(key);
      this.paint();
    }

    flash(text) {
      const m = document.createElement("div");
      m.className = "msg";
      m.textContent = text;
      this.rows.insertBefore(m, this.rows.firstChild);
      setTimeout(() => m.remove(), 4000);
    }

    focus() { this.search.focus(); }

    /** Search box hint: a host mode such as forwarding ("Forward to\u2026"); null restores it. */
    hint(text) { this.search.placeholder = text || "Search sessions"; }

    /** Drop an open rename (call when the menu closes). */
    reset() { const i = this.held && this.held.querySelector(".ren"); if (i) i.blur(); this.unhold(); }

    /** (Re)query. An unchanged list is left alone; a changed one slides its rows into place (morph). */
    load() {
      const q = this.search.value.trim();
      this.clr.hidden = !(this.opts.onCloseAll && (!this.opts.anyOpen || this.opts.anyOpen()));
      if (!this.rows.children.length) this.rows.innerHTML = '<div class="msg">Loading\u2026</div>';
      const gen = ++this.gen;
      this.unhold();
      this.syncPops();
      this.loadAgents();
      return this.querySessions(gen, q);
    }


    /**
     * Picked another agent: show its last list at once (cached) or dim the current rows, then
     * crossfade to the fresh list. The rows keep their height meanwhile so nothing jumps.
     */
    switchAgent() {
      const r = this.rows, id = E.Who.selected();
      r.style.minHeight = r.offsetHeight + "px";
      const cached = this.cache && this.cache.get(id);
      if (cached && !this.search.value.trim()) { this.list = cached.list; this.raw = cached.raw; this.paint(); this.fadeIn(); }
      else r.classList.add("dim");
      this.swapping = true;
      this.load();
    }

    // The last unsearched list, kept across page starts (app relaunch, overlay handoff, package
    // update): the first open shows it at once and the fresh query slides it into order, instead
    // of a "Loading" line standing in for the list.
    restore() {
      const v = (E.call("prefGet", { key: "chat.sessionlist" }) || {}).value;
      if (!v || !Array.isArray(v.list) || !v.list.length || this.rows.children.length) return;
      const sel = (E.Who.selected && E.Who.selected()) || "";
      if ((v.agent || "") !== sel) return;
      this.list = SessionList.nest(v.list);
      this.raw = JSON.stringify(v.list);
      this.paint();
    }
    persist(fresh) {
      const keep = ["key", "title", "label", "avatar", "primary", "parent", "at", "running", "unread", "channel"];
      const list = fresh.slice(0, 40).map((s) => {
        const o = {};
        for (const k of keep) if (s[k] != null) o[k] = s[k];
        if (s.preview) o.preview = String(s.preview).slice(0, 80);
        return o;
      });
      E.call("prefSet", { key: "chat.sessionlist", value: { agent: this.filtered || "", list } });
    }

    // Slide the rows in: from transparent for a fresh paint, from the dimmed level after a wait.
    fadeIn() {
      const r = this.rows, from = r.classList.contains("dim") ? "slInDim" : "slIn";
      r.classList.remove("dim");
      r.style.animation = "none";
      void r.offsetWidth;
      r.style.animation = from + " .22s ease-out";
      clearTimeout(this.minT);
      this.minT = setTimeout(() => { r.style.minHeight = ""; r.style.animation = ""; }, 260);
    }

    /** The agent the list is filtered to: the picked one, only while the agent row can show. */
    agentFilter() {
      const st = E.call("state") || {};
      if (!Array.isArray(st.capabilities) || !st.capabilities.includes("agents")) return undefined;
      return E.Who.selected() || undefined;
    }

    querySessions(gen, q) {
      this.filtered = this.agentFilter();
      return E.rpc("sessions", { limit: 60, search: q || undefined, subagents: true, agentId: this.filtered })
        .then((d) => {
          if (gen !== this.gen) return;
          const fresh = (d && d.sessions) || [], agent = this.agentFilter();
          const same = this.list && this.raw && JSON.stringify(fresh) === this.raw;
          const dimmed = this.rows.classList.contains("dim"), swapping = this.swapping;
          this.swapping = false;
          if (!q && agent) (this.cache || (this.cache = new Map())).set(agent, { raw: JSON.stringify(fresh), list: SessionList.nest(fresh) });
          // Nothing changed since what's on screen: leave the DOM alone (a rebuild re-decodes
          // every avatar image and blinks).
          if (same && !dimmed) { if (swapping) this.rows.style.minHeight = ""; this.syncPops(); return; }
          this.render(fresh);
          if (!q) this.persist(fresh);
          if (dimmed) this.fadeIn();
          else if (!swapping) this.rows.style.minHeight = "";
        })
        .catch((e) => { if (gen !== this.gen) return; this.swapping = false; this.rows.classList.remove("dim"); this.rows.style.minHeight = ""; this.rows.innerHTML = '<div class="msg">Couldn\u2019t load sessions: ' + E.ChatView.esc(e.message) + "</div>"; });
    }

    loadAgents() {
      const st = E.call("state") || {};
      if (!Array.isArray(st.capabilities) || !st.capabilities.includes("agents")) { this.renderAgents([]); return; }
      const gen = this.gen, request = this.agentsRequest = (this.agentsRequest || 0) + 1;
      E.rpc("agents", {})
        .then((d) => { if (gen === this.gen && request === this.agentsRequest) this.renderAgents((d && d.agents) || [], d && d.default); })
        .catch(() => { if (gen === this.gen && request === this.agentsRequest) this.renderAgents(this.agents || []); });
    }

    /**
     * Draws the agent row; fewer than two agents hides it. A pick that is missing (no pick yet, or
     * the agent is gone) falls to the default agent, or to none with one agent; the list reloads.
     */
    renderAgents(list, def) {
      const el = this.agentsEl;
      E.Who.seen(list, def);
      const changed = E.Who.reconcile(list, def);
      this.allAgents = list;
      list = this.agents = E.Who.visible(list);
      if (changed) this.querySessions(this.gen, this.search.value.trim());
      if (list.length >= 2) this.paintAgents();
      if (E.motion) E.motion.show(el, list.length >= 2, "collapse");
      else el.hidden = list.length < 2;
    }

    // An agent hidden or shown while the list is up (Settings, a new avatars map): redraw the
    // row and reload when the pick moved off the agent the list was filtered to.
    refilter() {
      if (!this.allAgents) return;
      const vis = E.Who.visible(this.allAgents);
      const ids = (l) => (l || []).map((a) => a.id).join("\n");
      if (ids(vis) !== ids(this.agents)) {
        this.agents = vis;
        if (E.motion) E.motion.show(this.agentsEl, vis.length >= 2, "collapse");
        else this.agentsEl.hidden = vis.length < 2;
      }
      if (this.agentFilter() !== this.filtered) this.querySessions(this.gen, this.search.value.trim());
    }

    paintAgents() {
      const esc = E.ChatView.esc, el = this.agentsEl, list = this.agents || [];
      if (list.length < 2) return;
      const cur = E.Who.selected();
      // Missing metadata is the legacy primary gateway, not one gateway per agent.
      const gateways = new Set(list.map((a) => a.gateway ? a.gateway.id : ""));
      this.multiGateway = gateways.size > 1;
      // Same agents as drawn: refresh metadata and move the ring without rebuilding pictures.
      const btns = el.querySelectorAll(".ag");
      if (btns.length === list.length && list.every((a, i) => btns[i].getAttribute("data-id") === a.id)) {
        btns.forEach((b, i) => this.paintAgent(b, list[i], cur));
        return;
      }
      el.innerHTML = list.map((a) =>
        '<button class="ag' + (a.id === cur ? " cur" : "") + '" data-id="' + esc(a.id) + '" data-key="' + esc(a.sessionKey) + '" data-name="' + esc(a.name) + '">' +
        '<div class="av">' + esc(a.emoji || initial(a.name)) + '</div><span class="name">' + esc(a.name) + '</span><span class="gateway" hidden></span></button>').join("");
      el.querySelectorAll(".ag").forEach((b, i) => this.paintAgent(b, list[i], cur));
    }

    paintAgent(b, a, cur) {
      const gateway = a.gateway, offline = !!gateway && gateway.online === false;
      b.classList.toggle("cur", a.id === cur);
      b.classList.toggle("offline", offline);
      // Do not disable offline picks: cached conversations still belong to this connection.
      // Unchanged values are left alone: a write re-styles the row mid-pull.
      const set = (k, v) => { v = String(v); if (b.getAttribute(k) !== v) b.setAttribute(k, v); };
      set("data-key", a.sessionKey);
      set("data-name", a.name);
      set("aria-label", a.name + (gateway ? " · " + gateway.name : "") + (offline ? (gateway.revoked ? " · Removed by gateway" : " · Offline") : ""));
      const name = b.querySelector(".name"), chip = b.querySelector(".gateway");
      if (name.textContent !== a.name) name.textContent = a.name;
      const label = gateway ? gateway.name || gateway.id : "";
      if (chip.textContent !== label) chip.textContent = label;
      if (chip.title !== label) chip.title = label;
      const show = this.multiGateway && !!gateway;
      if (E.motion) E.motion.show(chip, show, "pop");
      else chip.hidden = !show;
      this.paintAgentAv(b, a);
    }

    // Same picture as the top bar: the avatars package's, else the gateway thumb.
    paintAgentAv(b, a) {
      const w = E.Who.agent(a.id), src = w && w.img, av = b.querySelector(".av");
      const image = src ? 'url("' + src.replace(/"/g, "%22") + '")' : "";
      if (av._image !== image) {
        av._image = image;
        av.style.backgroundImage = image;
        av.classList.toggle("img", !!src);
      }
      const label = src ? "" : a.emoji || initial(a.name);
      if (av.textContent !== label) av.textContent = label;
    }

    // Spawned subagents sit right under their parent, indented by depth. Sessions with no
    // parent in the list (threads, channels, orphans) stay top-level. Every level runs by last
    // activity, newest first.
    static nest(list) {
      list = list.slice().sort((x, y) => (y.at || 0) - (x.at || 0));
      const by = new Map(list.map((s) => [s.key, s]));
      const kids = new Map(), top = [];
      for (const s of list) {
        if (s.parent && s.parent !== s.key && by.has(s.parent)) {
          if (!kids.has(s.parent)) kids.set(s.parent, []);
          kids.get(s.parent).push(s);
        } else top.push(s);
      }
      const out = [], seen = new Set();
      const walk = (s, d) => {
        if (seen.has(s.key)) return;
        seen.add(s.key);
        out.push(Object.assign({}, s, { _d: d }));
        for (const k of kids.get(s.key) || []) walk(k, d + 1);
      };
      for (const s of top) walk(s, 0);
      for (const s of list) walk(s, 0); // cycles: anything unreached shows flat
      return out;
    }

    render(list) {
      this.raw = JSON.stringify(list);
      this.list = SessionList.nest(list);
      this.paint();
    }

    // Bubbles came or went outside the list (a row was opened, a head dragged to the trash):
    // relight the dots without repainting the rows.
    syncPops() {
      if (!this.opts.popped) return;
      this.rows.querySelectorAll(".srow").forEach((r) => { const p = r.querySelector(".pop"); if (p) p.classList.toggle("on", !!this.opts.popped(r.dataset.key)); });
    }

    // Rows under a folded parent are skipped. A search unfolds everything so matches show.
    paint() {
      const esc = E.ChatView.esc, list = this.list;
      if (!list.length) { this.rows.innerHTML = '<div class="msg">No sessions.</div>'; return; }
      const cur = this.opts.current ? this.opts.current() : null;
      const all = !!this.search.value.trim();
      const rows = [];
      let hideBelow = Infinity;
      list.forEach((s, i) => {
        if (s._d > hideBelow) return;
        hideBelow = Infinity;
        let n = 0, run = false;
        for (let j = i + 1; j < list.length && list[j]._d > s._d; j++) { n++; run = run || !!list[j].running; }
        const open = all || this.open.has(s.key);
        if (n && !open) hideBelow = s._d;
        rows.push(Object.assign({}, s, { _n: n, _open: open, _run: run }));
      });
      const html = rows.map((s) => {
        const title = s.primary ? (primaryTitle() + " \u00b7 " + s.title) : s.title;
        return '<div class="srow' + (s.key === cur ? " cur" : "") + (s._d ? " kid" : "") + '"' + (s._d ? ' style="--d:' + Math.min(s._d, 3) + '"' : "") +
          ' data-key="' + esc(s.key) + '" data-title="' + esc(s.primary ? primaryTitle() : s.title) + '"' + (s.avatar ? ' data-av="' + esc(s.avatar) + '"' : "") +
          ' data-label="' + esc(s.label || "") + '" data-primary="' + (s.primary ? "1" : "0") + '">' +
          '<div class="av' + (s.running ? " run" : "") + (s.unread ? " unread" : "") + '">' + esc(initial(s.title)) + '</div>' +
          '<div class="tx"><div class="t">' + esc(title) + '</div><div class="p">' + esc(s.preview || s.channel || "") + '</div></div>' +
          (s._n ? '<button class="fold' + (s._open ? " open" : "") + (s._run && !s._open ? " run" : "") + '" aria-label="' + (s._open ? "Hide" : "Show") + ' subagents">' + s._n + ICON_FOLD + '</button>' : "") +
          '<button class="pop' + (this.opts.popped && this.opts.popped(s.key) ? " on" : "") + '" aria-label="Chat bubble"></button></div>';
      });
      this.morph(html);
      this.syncPops(); // the dots also flip outside paint, so a kept row's may be stale
      this.paintAvatars();
    }

    // Fresh rows onto the drawn ones by key: an unchanged row stays as it is, a changed one is
    // patched around its avatar. A wholesale rebuild re-decodes every picture and blinks, and the
    // list changes under an open menu all the time (a running session's preview).
    morph(html) {
      const tpl = document.createElement("template");
      tpl.innerHTML = html.join("");
      // A swiped row sits in a .sw-wrap (swipe.js) and moves with it; a row being renamed stays as is.
      const old = new Map(), top = (r) => (r.parentElement && r.parentElement.classList.contains("sw-wrap") ? r.parentElement : r);
      for (const r of this.rows.querySelectorAll(".srow")) if (r.dataset.key) old.set(r.dataset.key, r);
      const out = Array.from(tpl.content.children, (n, i) => {
        const o = old.get(n.dataset.key);
        if (!o) { n._sig = html[i]; return n; }
        old.delete(n.dataset.key);
        if (o._sig === html[i] || o === this.held) return top(o);
        o._sig = html[i];
        // class and style also carry swipe.js's live state (sw-fg/back/gone, transform, background).
        const swipe = ["sw-fg", "back", "gone"].filter((c) => o.classList.contains(c));
        for (const a of Array.from(o.attributes)) if (!n.hasAttribute(a.name) && a.name !== "style") o.removeAttribute(a.name);
        for (const a of n.attributes) if (a.name !== "style" && o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value);
        swipe.forEach((c) => o.classList.add(c));
        const d = n.style.getPropertyValue("--d");
        if (d) o.style.setProperty("--d", d); else o.style.removeProperty("--d");
        const oav = o.querySelector(".av"), nav = n.querySelector(".av");
        for (const c of ["run", "unread"]) oav.classList.toggle(c, nav.classList.contains(c));
        syncKids(o, oav.nextSibling, nav.nextSibling);
        return top(o);
      });
      // FLIP: a kept row that moved slides from where it was; the rest stay put, new ones appear.
      const was = new Map();
      for (const n of out) if (n.isConnected) was.set(n, n.offsetTop);
      const want = new Set(out);
      for (const c of Array.from(this.rows.children)) if (!want.has(c)) c.remove();
      out.forEach((n, i) => { if (this.rows.children[i] !== n) this.rows.insertBefore(n, this.rows.children[i] || null); });
      // Only on a list that's on screen: a hidden WebView freezes the timeline at the first frame, so
      // every moved row stays at its old spot (one row on top of another, a hole where it came from).
      // finish() makes sure it lands even if the clock stalls mid-slide.
      if (document.visibilityState !== "visible" || !this.rows.offsetParent) return;
      for (const [n, y] of was) {
        const dy = y - n.offsetTop;
        if (!dy || !n.animate) continue;
        if (n.getAnimations) n.getAnimations().forEach((a) => a.cancel());
        const a = n.animate([{ transform: "translateY(" + dy + "px)" }, { transform: "none" }], { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)" });
        setTimeout(() => { try { a.finish(); } catch (_) {} }, 400);
      }
    }

    paintAvatars() {
      for (const row of this.rows.querySelectorAll(".srow")) {
        const av = row.querySelector(".av");
        if (av) E.Who.avatar(av, row.getAttribute("data-key"), row.getAttribute("data-title"), row.getAttribute("data-av"));
      }
    }

    destroy() { this.gen++; clearTimeout(this.minT); if (this.offWho) this.offWho(); if (this.offStatus) this.offStatus(); if (this.offSwipe) this.offSwipe(); this.root.remove(); }
  }

  // Makes the nodes from `a` on (under `parent`) match those from `b` on, keeping every node whose
  // tag matches and writing only what differs. Swapping a row's text for an equal fresh copy
  // still repaints it mid-slide. Unmatched new nodes move in from `b`'s tree.
  function syncKids(parent, a, b) {
    while (b) {
      const nb = b.nextSibling;
      if (a && same(a, b)) { syncNode(a, b); a = a.nextSibling; }
      else parent.insertBefore(b, a);
      b = nb;
    }
    while (a) { const x = a.nextSibling; a.remove(); a = x; }
  }
  // Same tag and first class: `.fold` appearing before `.pop` (both buttons) is a new node, not `.pop` rewritten.
  const kind = (n) => n.nodeType === 1 ? (n.getAttribute("class") || "").split(" ")[0] : "";
  const same = (a, b) => a.nodeName === b.nodeName && kind(a) === kind(b);
  function syncNode(a, b) {
    if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
    for (const x of Array.from(a.attributes)) if (!b.hasAttribute(x.name)) a.removeAttribute(x.name);
    for (const x of b.attributes) if (a.getAttribute(x.name) !== x.value) a.setAttribute(x.name, x.value);
    syncKids(a, a.firstChild, b.firstChild);
  }
  SessionList.initial = initial;
  SessionList.primaryTitle = primaryTitle;
  SessionList.ICON_POP = ICON_POP;
  P.expose("SessionList", SessionList);
})();
