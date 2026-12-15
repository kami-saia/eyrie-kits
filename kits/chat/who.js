/*
 * Who: per-session identity (display name + avatar) for the chat feature.
 *
 * Identities come from an optional content package named `avatars` holding `map.json`:
 *   { "agent": { "img": "file.webp" }, "agents": { "<agentId>": { "img": "file.webp" }, ... },
 *     "sessions": { "<sessionKey>": { "name": "Short name", "img": "file.webp" }, ... } }
 * with the image files next to it. `agent` is the default identity (the top bar); `agents` gives
 * each gateway agent its own picture (the agent row and the top bar once that agent is picked).
 * `agents[id].hidden: true` marks a background agent (a reviewer, a worker): out of the picker, no
 * notifications. The user can flip it either way in Settings. The agent installs it with `module.put`; nothing personal is
 * bundled here. Without it every session falls back to the gateway's channel avatar, then to
 * the title's initial letter.
 *
 *   E.Who.ready.then(...)              // resolves once map.json was tried (never rejects)
 *   E.Who.info(key)                    // {name?, img?} or null
 *   E.Who.avatar(el, key, title, url?) // paints an image or the initial into el
 *   E.Who.name(key, fallback)         // map name, else fallback, else E.Who.kind(key) (never the key)
 *   E.Who.kind(key)                    // "Main" | "Automation" | "Subagent" | "Chat" from the key alone
 *   E.Who.agent(id?)                   // {img?} for an agent (no id: the default identity), or null
 *   E.Who.selected()                   // the agent id picked in the sessions panel, or null
 *   E.Who.select(id)                   // pick one (null clears); persisted, fires onChange
 *   E.Who.seen(agents, def?)           // [{id, name, avatar?, emoji?}] from the harness: thumbs, labels, default id
 *   E.Who.agentLabel(id)               // emoji or initial for an agent without a picture
 *   E.Who.agentOffline(id)             // its gateway reported offline (picker greys it out)
 *   E.Who.agentRevoked(id)             // its gateway removed this device (no reconnect until re-paired)
 *   E.Who.defaultAgent()               // the harness's default agent id, once seen
 *   E.Who.agentName(id?)               // the agent's name: map.json (`agent.name` / `agents[id].name`),
 *                                      // else the harness's; no id = the default agent. Null if unknown.
 *   E.Who.hidden(id)                   // hidden: the user's pick in Settings (pref `agents.visibility`,
 *                                      // {id: "hidden"|"shown"}), else map.json's `agents[id].hidden`
 *                                      // (`@gw/id` falls back to the bare id).
 *                                      // Out of the picker; the app posts no notifications for it.
 *   E.Who.setHidden(id, on)            // the user's pick; persisted, fires onChange
 *   E.Who.visible(agents)              // the list without hidden agents
 */
(function () {
  "use strict";
  const E = window.eyrie;
  const P = E.pkg();
  const PKG = "avatars";
  let map = {}, agents = {}, self = null, rev = "";
  const thumbs = {};
  const PREF = "chat.agent";
  let sel = (E.call("prefGet", { key: PREF }) || {}).value;
  if (typeof sel !== "string" || !sel) sel = null;
  // Image urls carry the package version: a replaced file under the same name must not come
  // from the WebView's image cache.
  const url = (f) => E.pkgUrl(PKG, f) + rev;
  const listeners = new Set();

  function initial(t) { const m = String(t || "?").replace(/^[#@]/, "").match(/[A-Za-z0-9]/); return m ? m[0].toUpperCase() : "\u2022"; }

  function fetchMap() {
    return fetch(E.pkgUrl(PKG, "map.json"), { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { map = (j && j.sessions) || {}; agents = (j && j.agents) || {}; self = (j && j.agent) || null; }, () => { map = {}; agents = {}; self = null; })
      .then(() => { if (lastList) reconcile(lastList, defAgent); fire(); });
  }
  function fire() { for (const f of listeners) try { f(); } catch (_) {} }
  const ready = fetchMap();
  // A new avatars package swaps identities live.
  P.on("module.updated", (p) => { if (p && p.name === PKG) { rev = p.version ? "?v=" + encodeURIComponent(p.version) : ""; fetchMap(); } });

  function info(key) { return (key && map[key]) || null; }
  // An agent's main session speaks as the agent: its gateway identity when the map has nothing.
  function mainAgent(key) {
    const p = String(key || "").replace(/^@[^/]+\//, "").split(":");
    return p[0] === "agent" && p[2] === "main" && p.length === 3 ? (String(key).match(/^@[^/]+\//) || [""])[0] + p[1] : null;
  }
  function name(key, fallback) { const i = info(key); return (i && i.name) || agentName(mainAgent(key)) || fallback || kind(key); }
  // HARNESS: a name for a session nothing has titled yet. Never the key: its tail is usually a
  // uuid. OpenClaw keys read `[@gateway/]agent:<agent>:<kind>:...`; the kind is all a key says.
  function kind(key) {
    const p = String(key || "").replace(/^@[^/]+\//, "").split(":");
    if (p[0] !== "agent") return "Chat";
    return { cron: "Automation", subagent: "Subagent", main: "Main" }[p[2]] || "Chat";
  }
  function img(key, fallback) {
    const i = info(key);
    if (i && i.img) return url(i.img);
    const a = mainAgent(key), own = a && (agent(a) || (a === defAgent ? agent(null) : null));
    return (own && own.img) || fallback || null;
  }

  function avatar(el, key, title, url) {
    const src = img(key, url);
    // Unchanged = untouched: a rewrite of the same picture can still blink.
    const bg = src ? 'url("' + src.replace(/"/g, "%22") + '")' : "", txt = src ? "" : initial(title || name(key));
    if (el._bg !== bg) { el._bg = bg; el.style.backgroundImage = bg; }
    el.classList.toggle("img", !!src);
    if (el.textContent !== txt) el.textContent = txt;
  }

  // A picked agent: the package's picture for it, else the gateway's thumb, else null (callers
  // fall back further). No id: the default identity.
  function agent(id) {
    if (id) {
      const a = agents[id];
      if (a && a.img) return { img: url(a.img) };
      return thumbs[id] ? { img: thumbs[id] } : null;
    }
    if (self && self.img) return { img: url(self.img) };
    // No package picture: the default agent's gateway identity (a hosted pod's own face).
    if (defAgent && thumbs[defAgent]) return { img: thumbs[defAgent] };
    return self ? { img: null } : null;
  }
  function selected() { return sel; }
  function select(id) {
    id = typeof id === "string" && id ? id : null;
    if (id === sel) return;
    sel = id;
    E.call("prefSet", { key: PREF, value: id });
    fire();
  }
  const labels = {}, names = {}, offline = {}, revoked = {};
  let defAgent = null, lastList = null;
  function seen(list, def) {
    lastList = list || [];
    let changed = false;
    // A lone agent is the default even when the gateway names none.
    if (!def && list && list.length === 1 && list[0] && list[0].id) def = list[0].id;
    if (def && def !== defAgent) { defAgent = def; changed = true; }
    for (const a of list || []) {
      if (!a || !a.id) continue;
      if (a.avatar && thumbs[a.id] !== a.avatar) { thumbs[a.id] = a.avatar; changed = true; }
      const l = a.emoji || initial(a.name || a.id);
      if (labels[a.id] !== l) { labels[a.id] = l; changed = true; }
      const n = a.name || null;
      if (names[a.id] !== n) { names[a.id] = n; changed = true; }
      const off = !!a.gateway && a.gateway.online === false;
      if (!!offline[a.id] !== off) { offline[a.id] = off; changed = true; }
      const rev = !!a.gateway && a.gateway.revoked === true;
      if (!!revoked[a.id] !== rev) { revoked[a.id] = rev; changed = true; }
    }
    if (changed) fire();
  }
  // Keep the picked agent valid for the current agent list (a removed pairing drops its rows):
  // fewer than two agents = no pick; a vanished pick falls back to the default, else the first.
  // Returns true when the pick changed.
  // Hidden agents never hold the pick; with hidden ones around, a single visible agent stays picked
  // so the session list keeps filtering the hidden ones out.
  function reconcile(list, def) {
    list = list || [];
    for (const m of [offline, revoked]) for (const id of Object.keys(m)) if (!list.some((a) => a && a.id === id)) delete m[id];
    const vis = visible(list);
    let want = sel;
    if (list.length < 2 || !vis.length) want = null;
    else if (!vis.some((a) => a.id === sel)) want = vis.some((a) => a.id === def) ? def : vis[0].id;
    if (want === sel) return false;
    select(want);
    return true;
  }
  // Same rule as the native notifier (MessageNotifier.isHiddenAgent).
  const VIS = "agents.visibility";
  function picks() { const v = (E.call("prefGet", { key: VIS }) || {}).value; return v && typeof v === "object" && !Array.isArray(v) ? v : {}; }
  function hidden(id) {
    if (!id) return false;
    const p = picks()[id];
    if (p === "hidden" || p === "shown") return p === "hidden";
    const a = agents[id] || agents[bare(id)];
    return !!(a && a.hidden === true);
  }
  // `@gateway/id` -> `id`: a map.json flag covers the same agent on every gateway.
  function bare(id) { const m = /^@[^/@]+\/(.+)$/.exec(id); return m ? m[1] : id; }
  function setHidden(id, on) {
    if (!id) return;
    const p = Object.assign({}, picks());
    p[id] = on ? "hidden" : "shown";
    E.call("prefSet", { key: VIS, value: p });
    if (lastList) reconcile(lastList, defAgent);
    fire();
  }
  function visible(list) { return (list || []).filter((a) => a && !hidden(a.id)); }
  // What to draw for an agent with no picture: its emoji, else its initial. Null if never seen.
  function agentLabel(id) { return (id && labels[id]) || null; }
  function defaultAgent() { return defAgent; }
  // True when the agent's own gateway reported offline (secondary pairings); unknown = false.
  function agentOffline(id) { return !!(id && offline[id]); }
  // True when the agent's gateway no longer accepts this device (it removed the pairing).
  function agentRevoked(id) { return !!(id && revoked[id]); }
  function agentName(id) {
    const def = !id || id === defAgent;
    const own = id && agents[id] && agents[id].name;
    return own || (def && self && self.name) || (id ? names[id] : defAgent && names[defAgent]) || null;
  }

  // Offline marks must hold before the sessions menu ever opens (a picked secondary after a
  // restart): learn the agent list at start and on every connection change. A single-agent
  // harness answers too: that's where the default agent's own name and picture come from.
  function learn() {
    E.rpc("agents", {}).then((d) => { if (d) { seen(d.agents, d.default); reconcile(d.agents, d.default); } }, () => {});
  }
  learn();
  P.on("status", learn);

  P.expose("Who", { ready, info, name, kind, img, avatar, initial, agent, agentLabel, agentName, agentOffline, agentRevoked, defaultAgent, selected, select, seen, reconcile, hidden, setHidden, visible, onChange: (f) => { listeners.add(f); return () => listeners.delete(f); } });
})();
