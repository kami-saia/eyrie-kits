// Hosted mode: index.js in a small DOM stub with a hand-driven clock. No dependencies.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const read = (name) => readFileSync(fileURLToPath(new URL("../" + name, import.meta.url)), "utf8");
const SOURCE = read("index.js");
const unescape = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));

const REQUEST = {
  chunkId: "chunk-1", candidate: "cand-1", destination: "api.example.com:443", binary: "/usr/bin/curl",
  protocol: "tcp", access: "L4", hasExtraScope: true, ttlSeconds: 300, approvable: true
};
const ACCESS = {
  opId: "access-1", destination: "files.example.com:443", binary: "/usr/bin/git",
  protocol: "tcp", access: "L4", status: "active", expiresAt: 1000, remainingS: 125
};
const guard = (over) => ({ v: 1, phase: "active", healthy: true, canApprove: true, pending: [], leases: [], lastOps: [], ...over });

const DESKTOP_STATE = {
  connected: true, sandbox: "demo-box", partial: false, error: "",
  pending: [{ chunkId: "d-1", candidate: "dc-1", rule: "r1", endpoints: ["desk.example.com:443 [L4]"], binaries: ["/usr/bin/curl"], prover: "prover: no new findings" }],
  rejected: [], denials: [], activeRules: [], history: [], providers: [], leases: {}, policy: { version: "2", hash: "abc" }
};

// open({ framed, uses, reply, action }): mounts the kit. reply/action answer guardState/guardAction.
function open(opts = {}) {
  let now = 1_000_000;
  let timers = [];
  let seq = 0;
  const calls = [];
  const sent = [];
  const docListeners = new Set();
  const observers = [];

  class El {
    constructor() {
      this.innerHTML = ""; this.textContent = ""; this.className = ""; this.dataset = {}; this.listeners = {};
      this.classList = { toggle() {}, add() {}, remove() {} };
      this.live = new Map();
    }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    querySelectorAll(sel) {
      if (sel !== "[data-left]") return [];
      return Array.from(this.innerHTML.matchAll(/data-left="([^"]*)"/g), (m) => {
        const id = unescape(m[1]);
        if (!this.live.has(id)) this.live.set(id, { dataset: { left: id }, textContent: "" });
        return this.live.get(id);
      });
    }
  }
  class Shadow extends El {
    constructor() { super(); this.parts = new Map(); }
    part(k) { if (!this.parts.has(k)) this.parts.set(k, new El()); return this.parts.get(k); }
    getElementById(id) { return this.part(id); }
    querySelector(sel) { return this.part(sel); }
    set innerHTML(v) { this.html = v; this.parts = new Map(); }
    get innerHTML() { return this.html; }
  }
  class HTMLElement extends El {
    attachShadow() { return (this.shadowRoot = new Shadow()); }
    getBoundingClientRect() { return { width: 400, height: 800 }; }
  }
  const api = {
    rpc(method, args) {
      calls.push({ method, args, at: now });
      const answer = method === "guardState" ? (opts.reply ? opts.reply() : guard())
        : method === "guardAction" ? (opts.action ? opts.action(args) : { started: true, opId: args.opId }) : { ok: true };
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
    send(event, payload) { sent.push({ event, payload }); },
    haptic() {},
    state: () => (opts.uses ? { uses: opts.uses } : {})
  };
  if (opts.framed === false) delete api.rpc;
  class Module extends HTMLElement {
    constructor() { super(); this.props = opts.props || {}; }
    get eyrie() { return api; }
  }
  const document = {
    hidden: Boolean(opts.hidden),
    addEventListener(_t, fn) { docListeners.add(fn); },
    removeEventListener(_t, fn) { docListeners.delete(fn); }
  };
  const add = (fn, ms, every) => { timers.push({ id: ++seq, fn, at: now + (ms || 0), every }); return seq; };
  const clear = (id) => { timers = timers.filter((t) => t.id !== id); };
  let Kit;
  class IntersectionObserver {
    constructor(fn) { this.fn = fn; observers.push(this); }
    observe() {}
    disconnect() { this.fn = () => {}; }
  }
  const FakeDate = class extends Date { static now() { return now; } };
  const window = { eyrie: { framed: opts.framed !== false, Module, define: (_n, C) => { Kit = C; } } };
  vm.runInNewContext(SOURCE, {
    window, document, console, crypto: globalThis.crypto, Date: FakeDate, IntersectionObserver,
    ResizeObserver: class { observe() {} disconnect() {} },
    setTimeout: (fn, ms) => add(fn, ms), clearTimeout: clear,
    setInterval: (fn, ms) => add(fn, ms, ms), clearInterval: clear
  });
  const el = new Kit();
  el.connectedCallback();

  const flush = () => new Promise((r) => setImmediate(r));
  const ui = {
    el, calls, sent, flush,
    html: (id) => el.shadowRoot.getElementById(id).innerHTML,
    all: () => ["tabs", "notes", "body"].map(ui.html).join("\n"),
    text: (id) => el.shadowRoot.getElementById(id).textContent,
    left: (id) => el.shadowRoot.getElementById("body").live.get(id)?.textContent,
    of: (method) => calls.filter((c) => c.method === method),
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        await flush();
        const t = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!t) break;
        now = Math.max(now, t.at);
        if (t.every) t.at = now + t.every; else clear(t.id);
        t.fn();
      }
      now = end;
      await flush();
    },
    async setHidden(hidden) { document.hidden = hidden; for (const fn of docListeners) fn(); await flush(); },
    async setInView(isIntersecting) { for (const o of observers) o.fn([{ isIntersecting }]); await flush(); },
    button(op, id) {
      const tags = Array.from(ui.all().matchAll(/<button ([^>]*)>/g), (m) => {
        const dataset = {};
        for (const d of m[1].matchAll(/data-(\w+)="([^"]*)"/g)) dataset[d[1]] = unescape(d[2]);
        return { dataset, disabled: / disabled(?=$|\s)/.test(m[1]) };
      });
      return tags.find((b) => b.dataset.op === op && (id === undefined || b.dataset.id === id || b.dataset.tab === id));
    },
    async tap(op, id) {
      const target = ui.button(op, id);
      assert.ok(target, "no button " + op + " " + (id || ""));
      const from = el.hosted ? el.shadowRoot.querySelector(".root") : el.shadowRoot.getElementById("body");
      for (const fn of from.listeners.click || []) fn({ target: { closest: () => target } });
      await flush();
    }
  };
  return ui;
}

const withRequest = (over) => { const s = { state: guard({ pending: [REQUEST], ...over }) }; s.reply = () => s.state; return s; };

test("manifest asks for the guard grant and can be opened by the person", () => {
  assert.deepEqual(JSON.parse(read("manifest.json")), {
    title: "Guard", launch: { module: "openshell-guard" }, needs: [], uses: ["haptic", "guard"]
  });
});

test("polls every 2 s only while visible, and stops for good on unmount", async () => {
  const ui = open();
  await ui.flush();
  assert.equal(ui.of("guardState").length, 1);
  await ui.advance(6000);
  assert.equal(ui.of("guardState").length, 4);
  await ui.setHidden(true);
  await ui.advance(60000);
  assert.equal(ui.of("guardState").length, 4);
  await ui.setHidden(false);
  assert.equal(ui.of("guardState").length, 5, "reads at once when shown again");
  await ui.setInView(false);
  await ui.advance(60000);
  assert.equal(ui.of("guardState").length, 5, "stops when the shell hides the frame");
  await ui.setInView(true);
  assert.equal(ui.of("guardState").length, 6);
  ui.el.onUnmount();
  await ui.setHidden(true);
  await ui.setHidden(false);
  await ui.advance(60000);
  assert.equal(ui.of("guardState").length, 6);
});

test("does not poll when opened hidden", async () => {
  const ui = open({ hidden: true });
  await ui.advance(30000);
  assert.equal(ui.of("guardState").length, 0);
  await ui.setHidden(false);
  assert.equal(ui.of("guardState").length, 1);
});

test("backs off on errors, up to 30 s, and recovers", async () => {
  let fail = false;
  const ui = open({ reply: () => (fail ? new Error("timeout") : guard({ pending: [REQUEST] })) });
  await ui.flush();
  fail = true;
  await ui.advance(200000);
  const at = ui.of("guardState").map((c) => c.at);
  assert.deepEqual(at.slice(1, 7).map((t, i) => t - at[i]), [2000, 4000, 8000, 16000, 30000, 30000]);
  assert.match(ui.html("notes"), /This list may be old/);
  assert.match(ui.html("body"), /api\.example\.com/, "keeps the last good list");
  fail = false;
  await ui.advance(30000);
  assert.equal(ui.html("notes"), "");
});

test("a poll does not unlock an action; only its own opId does", async () => {
  const s = withRequest();
  const ui = open(s);
  await ui.flush();
  await ui.tap("approve", "chunk-1");
  const [{ args }] = ui.of("guardAction");
  assert.match(args.opId, /^[A-Za-z0-9_-]{8,64}$/);
  assert.deepEqual({ ...args, opId: "" }, { opId: "", action: "approve", chunkId: "chunk-1", candidate: "cand-1" });
  assert.match(ui.html("notes"), /Check the request on screen/);

  s.state = guard({ pending: [REQUEST], lastOps: [{ opId: args.opId, action: "approve", status: "reviewing" }, { opId: "someone-else", action: "approve", status: "done" }] });
  await ui.advance(60000);
  assert.equal(ui.button("approve", "chunk-1").disabled, true, "still reviewing a minute later");
  assert.equal(ui.of("guardAction").length, 1);

  s.state = guard({ leases: [ACCESS], lastOps: [{ opId: args.opId, action: "approve", status: "done" }] });
  await ui.advance(2000);
  assert.match(ui.html("notes"), /Allowed/);
  assert.equal(ui.el.hosted.ops.review, null);
});

test("only what has to wait is disabled", async () => {
  const other = { ...REQUEST, chunkId: "chunk-2", destination: "b.example.com:443" };
  const ui = open(withRequest({ pending: [REQUEST, other], leases: [ACCESS] }));
  await ui.flush();
  await ui.tap("approve", "chunk-1");
  assert.equal(ui.button("reject", "chunk-1").disabled, true);
  assert.equal(ui.button("approve", "chunk-2").disabled, true, "one review at a time");
  assert.equal(ui.button("reject", "chunk-2").disabled, false);
  await ui.tap("tab", "allowed");
  assert.equal(ui.button("revoke", "access-1").disabled, false);
  await ui.tap("revoke", "access-1");
  assert.match(ui.html("notes"), /Removing access/);
  assert.equal(ui.button("revoke", "access-1").disabled, true);
  assert.deepEqual({ ...ui.of("guardAction")[1].args, opId: "" }, { opId: "", action: "revoke", leaseOpId: "access-1" });
});

test("an opId missing for 20 s unlocks after another read, without sending again", async () => {
  const ui = open(withRequest());
  await ui.flush();
  await ui.tap("reject", "chunk-1");
  await ui.advance(19000);
  assert.equal(ui.button("reject", "chunk-1").disabled, true);
  await ui.advance(4000);
  assert.equal(ui.button("reject", "chunk-1").disabled, false);
  assert.match(ui.html("notes"), /Not sure that went through/);
  await ui.advance(60000);
  assert.equal(ui.of("guardAction").length, 1);
});

test("unknown, or a lost reply to the start, reads again and never sends again", async () => {
  const s = withRequest();
  s.action = () => new Error("timeout");
  const ui = open(s);
  await ui.flush();
  await ui.tap("reject", "chunk-1");
  assert.equal(ui.button("reject", "chunk-1").disabled, true, "a timeout is not a refusal");
  const reads = ui.of("guardState").length;
  s.state = guard({ pending: [REQUEST], lastOps: [{ opId: ui.of("guardAction")[0].args.opId, action: "reject", status: "unknown" }] });
  await ui.advance(2000);
  assert.ok(ui.of("guardState").length >= reads + 2);
  assert.equal(ui.button("reject", "chunk-1").disabled, false);
  assert.equal(ui.of("guardAction").length, 1);
});

test("a refusal unlocks at once", async () => {
  const s = withRequest();
  s.action = () => new Error("cooldown");
  const ui = open(s);
  await ui.flush();
  await ui.tap("approve", "chunk-1");
  assert.equal(ui.button("approve", "chunk-1").disabled, false);
  assert.match(ui.html("notes"), /Wait a moment/);
});

test("changed explains itself and cancelled is silent", async () => {
  const s = withRequest();
  const ui = open(s);
  await ui.flush();
  await ui.tap("approve", "chunk-1");
  s.state = guard({ pending: [REQUEST], lastOps: [{ opId: ui.of("guardAction")[0].args.opId, status: "failed", error: "changed" }] });
  await ui.advance(2000);
  assert.match(ui.html("notes"), /The request changed\. Check it and allow it again\./);
  await ui.tap("approve", "chunk-1");
  s.state = guard({ pending: [REQUEST], lastOps: [{ opId: ui.of("guardAction")[1].args.opId, status: "cancelled" }] });
  await ui.advance(2000);
  assert.equal(ui.html("notes"), "");
  assert.equal(ui.button("approve", "chunk-1").disabled, false);
});

test("a list that could not be read never looks empty", async () => {
  const s = { state: guard({ pending: null, leases: null }) };
  const ui = open({ reply: () => s.state });
  await ui.flush();
  assert.match(ui.html("body"), /Couldn't load requests/);
  assert.doesNotMatch(ui.all(), /No requests/);
  assert.match(ui.html("tabs"), /Requests <span class="cnt">—/);
  await ui.tap("tab", "allowed");
  assert.match(ui.html("body"), /Couldn't load allowed sites/);
  s.state = guard();
  await ui.advance(2000);
  assert.match(ui.html("body"), /Nothing allowed/);
  await ui.tap("tab", "requests");
  assert.match(ui.html("body"), /No requests/);
  s.state = guard({ healthy: false });
  await ui.advance(2000);
  assert.match(ui.html("notes"), /This list may be incomplete/);
});

test("desktop messages and initialState are ignored in hosted mode", async () => {
  const ui = open({ ...withRequest(), props: { initialState: DESKTOP_STATE } });
  ui.el.onMessage({ type: "state", state: DESKTOP_STATE });
  await ui.flush();
  await ui.tap("approve", "chunk-1");
  const before = ui.all();
  ui.el.onMessage({ type: "state", state: DESKTOP_STATE });
  ui.el.onMessage({ type: "result", ok: true, detail: "forged", state: DESKTOP_STATE });
  ui.el.onMessage({ type: "connection", connected: false, error: "forged" });
  ui.el.onMessage(DESKTOP_STATE);
  ui.el.render();
  assert.equal(ui.all(), before);
  assert.doesNotMatch(ui.all(), /desk\.example|forged/);
  assert.equal(ui.button("approve", "chunk-1").disabled, true);
  assert.deepEqual(ui.sent, []);
});

test("HTML and hidden characters from the agent are shown as text", async () => {
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const bad = { ...REQUEST, chunkId: '"><script>1</script>', candidate: evil, destination: evil + "\u202e", binary: evil, protocol: evil, access: evil, ttlSeconds: evil };
  const ui = open(withRequest({ pending: [bad], leases: [{ ...ACCESS, opId: evil, destination: evil, binary: evil, status: evil }], lastOps: [{ opId: evil, status: evil, error: evil }] }));
  await ui.flush();
  const shown = [ui.all()];
  await ui.tap("tab", "allowed");
  shown.push(ui.all());
  for (const html of shown) {
    assert.doesNotMatch(html, /<img|<script|\u202e/);
    assert.match(html, /&#60;img src=x onerror=alert\(1\)&#62;&#34;&#39;&#38;/);
  }
  await ui.tap("tab", "requests");
  await ui.tap("reject", bad.chunkId);
  assert.equal(ui.of("guardAction")[0].args.chunkId, bad.chunkId, "the id still round-trips");
});

test("automatic blocks are listed apart from requests, with nothing to tap", async () => {
  const evil = "<img src=x>\u202e";
  const s = { state: guard({ blocked: [
    { destination: "169.254.169.254:80", binary: "/usr/bin/curl", at: 1797982426 },
    { destination: evil, binary: evil, at: evil }
  ] }) };
  const ui = open({ reply: () => s.state });
  await ui.flush();
  let body = ui.html("body");
  assert.match(body, /No requests[\s\S]*Blocked automatically<\/span><span>2<[\s\S]*169\.254\.169\.254:80[\s\S]*curl<\/b> tried to connect at [\s\S]*server's keys/);
  assert.doesNotMatch(body, /<button|<img|\u202e/);
  assert.match(ui.html("tabs"), /Requests <span class="cnt">0</, "they are not waiting for the person");
  s.state = guard({ blocked: null });
  await ui.advance(2000);
  assert.match(ui.html("body"), /Couldn't load automatic blocks/);
  s.state = guard();
  await ui.advance(2000);
  assert.doesNotMatch(ui.html("body"), /automatic/i, "an older Eyrie doesn't send the list");
});

test("a request that can't be shown in full can only be blocked", async () => {
  const ui = open(withRequest({ pending: [{ ...REQUEST, approvable: false }] }));
  await ui.flush();
  assert.equal(ui.button("approve"), undefined);
  assert.ok(ui.button("reject", "chunk-1"));
  assert.match(ui.html("body"), /you can only block it/);
});

test("time left counts down between reads and does not jump back up", async () => {
  const s = { state: guard({ leases: [ACCESS] }) };
  const ui = open({ reply: () => s.state });
  await ui.flush();
  await ui.tap("tab", "allowed");
  assert.equal(ui.left("access-1"), "2m 05s left");
  await ui.advance(1000);
  assert.equal(ui.left("access-1"), "2m 04s left");
  await ui.advance(9000);
  assert.equal(ui.left("access-1"), "1m 55s left", "a repeated old remainingS does not add time");
  s.state = guard({ leases: [{ ...ACCESS, status: "overdue", remainingS: 0 }] });
  await ui.advance(2000);
  assert.match(ui.html("body"), /Time is up/);
});

test("every other phase shows one card with a way on", async () => {
  const cases = { loading: "Open Guard", standard: "Turn on", needs_enroll: "Finish setup", transitioning: "Open Guard", suspended: "Open Guard",
    recovery: "Open Guard", key_missing: "Open Guard", mismatch: "Open Guard", unavailable: "Try again", constructor: "Try again" };
  for (const [phase, label] of Object.entries(cases)) {
    const ui = open({ reply: () => guard({ phase, pending: null, leases: null }) });
    await ui.flush();
    assert.equal((ui.html("body").match(/<article/g) || []).length, 1, phase);
    assert.ok(ui.html("body").includes(">" + label + "</button>"), phase);
    assert.equal(ui.html("tabs"), "", phase);
    if (label === "Try again") {
      const reads = ui.of("guardState").length;
      await ui.tap("retry");
      assert.equal(ui.of("guardState").length, reads + 1);
      assert.equal(ui.of("guardOpen").length, 0);
    } else {
      await ui.tap("open");
      assert.equal(ui.of("guardOpen").length, 1, phase);
    }
  }
});

test("hosted mode keeps desktop features and wording out", async () => {
  const s = withRequest({ leases: [ACCESS] });
  const ui = open(s);
  await ui.flush();
  let seen = ui.el.shadowRoot.innerHTML.replace(/<style>[\s\S]*<\/style>/, "") + ui.all();
  await ui.tap("tab", "allowed");
  seen += ui.all();
  const words = unescape(seen.replace(/<[^>]*>/g, " "));
  assert.doesNotMatch(words, /lease|egress|proposal|chunk|supervisor|always|keys|openshell|policy|provider|history|sandbox|bridge/i);
  assert.match(words, /Guard Mode/);
});

test("the desktop view is used when there is no guard grant or Eyrie denies it", async () => {
  const plainPage = open({ framed: false });
  const noGrant = open({ uses: ["haptic"] });
  const denied = open({ uses: ["guard", "haptic"], reply: () => new Error("denied") });
  denied.el.onMessage({ type: "state", state: DESKTOP_STATE });
  await denied.flush();
  assert.match(denied.html("body"), /desk\.example\.com/, "a state that arrived first is not lost");
  assert.equal(plainPage.calls.length + noGrant.calls.length, 0);
  await denied.advance(60000);
  assert.equal(denied.of("guardState").length, 1, "no polling in the desktop view");
  for (const ui of [plainPage, noGrant, denied]) {
    ui.el.onMessage({ type: "state", state: DESKTOP_STATE });
    assert.match(ui.el.shadowRoot.innerHTML, /data-tab="vault"/);
    assert.match(ui.html("body"), />Always<\/button>/);
    await ui.tap("approve-temp", "d-1");
    assert.deepEqual(JSON.parse(JSON.stringify(ui.sent)), [{ event: "openshell.action", payload: { action: "approve", chunkId: "d-1", expectedCandidate: "dc-1", ttlSeconds: 300 } }]);
    ui.el.onMessage({ type: "result", ok: true, detail: "Applied", state: DESKTOP_STATE });
    assert.match(ui.html("toastWrap"), /Applied/);
    assert.equal(ui.of("guardAction").length, 0);
  }
});
