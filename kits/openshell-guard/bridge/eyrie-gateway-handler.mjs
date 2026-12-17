#!/usr/bin/env node
/**
 * Prod-grade Eyrie <-> OpenShell Guard host-side operator handler.
 * Zero external dependencies (Node 22+).
 *
 * - Runs on the trusted host outside any OpenShell sandbox.
 * - Maintains ONE persistent WebSocket to the local OpenClaw Gateway (~15 ms RPC, zero CLI cold starts).
 * - Connects to the authenticated loopback openshell-guard-bridge.mjs using its 0600 --token-file.
 * - Streams bridge SSE updates straight to the paired Eyrie phone via node.invoke module.send.
 * - Polls ui.events over the persistent WS every 250 ms and forwards openshell.action intents to POST /api/action.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

function parseArgs(argv) {
  const opts = {
    bridge: "http://127.0.0.1:18991",
    tokenFile: process.env.OPENSHELL_GUARD_TOKEN_FILE || "",
    node: "",
    instance: "main",
    pollMs: 250,
    gatewayUrl: process.env.OPENCLAW_GATEWAY_URL || "",
    gatewayToken: process.env.OPENCLAW_GATEWAY_TOKEN || ""
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--bridge") opts.bridge = argv[++i];
    else if (a === "--token-file") opts.tokenFile = argv[++i];
    else if (a === "--node") opts.node = argv[++i];
    else if (a === "--instance") opts.instance = argv[++i];
    else if (a === "--poll-ms") opts.pollMs = Math.max(100, Number(argv[++i]));
    else if (a === "--url") opts.gatewayUrl = argv[++i];
    else if (a === "--token") opts.gatewayToken = argv[++i];
  }
  return opts;
}

function resolveGatewayConn(opts) {
  let cfg = {};
  const cfgPath = process.env.OPENCLAW_CONFIG_PATH || join(process.env.HOME || "", ".openclaw", "openclaw.json");
  try { cfg = JSON.parse(readFileSync(cfgPath, "utf8")); } catch {}
  const port = cfg.gateway?.port || Number(process.env.OPENCLAW_GATEWAY_PORT) || 18789;
  const url = opts.gatewayUrl || "ws://127.0.0.1:" + port;
  const cfgTok = typeof cfg.gateway?.auth?.token === "string" ? cfg.gateway.auth.token : "";
  const token = opts.gatewayToken || cfgTok;
  return { url, token };
}

class PersistentGatewayClient {
  constructor(conn) {
    this.conn = conn;
    this.ws = null;
    this.pending = new Map();
    this.seq = 0;
    this.readyPromise = null;
  }

  async connect() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = new Promise((resolveConn, rejectConn) => {
      const ws = new WebSocket(this.conn.url);
      let authed = false;
      const timer = setTimeout(() => {
        if (!authed) { try { ws.close(); } catch {} rejectConn(new Error("gateway WS handshake timeout")); }
      }, 15000);

      ws.addEventListener("error", () => {
        if (!authed) { clearTimeout(timer); rejectConn(new Error("gateway WS error")); }
      });
      ws.addEventListener("close", () => {
        clearTimeout(timer);
        this.ws = null;
        this.readyPromise = null;
        for (const [, p] of this.pending) p.rej(new Error("gateway WS closed"));
        this.pending.clear();
        if (!authed) rejectConn(new Error("gateway WS closed before auth"));
      });
      ws.addEventListener("message", async (ev) => {
        let f;
        try { f = JSON.parse(String(ev.data)); } catch { return; }
        if (f.type === "event" && f.event === "connect.challenge") {
          try {
            await this._sendRaw(ws, "connect", {
              minProtocol: 3,
              maxProtocol: 4,
              client: { id: "cli", version: "1.0.0", platform: process.platform, mode: "cli" },
              role: "operator",
              scopes: ["operator.read", "operator.write"],
              auth: { token: this.conn.token }
            });
            authed = true;
            this.ws = ws;
            clearTimeout(timer);
            resolveConn();
          } catch (err) {
            clearTimeout(timer);
            try { ws.close(); } catch {}
            rejectConn(err);
          }
          return;
        }
        if (f.type === "res" && this.pending.has(f.id)) {
          const { res, rej } = this.pending.get(f.id);
          this.pending.delete(f.id);
          if (f.ok) res(f.payload);
          else rej(new Error(f.error?.message || JSON.stringify(f.error) || "gateway error"));
        }
      });
    });
    return this.readyPromise;
  }

  _sendRaw(ws, method, params, timeoutMs = 15000) {
    return new Promise((res, rej) => {
      const id = "og-" + (++this.seq);
      const t = setTimeout(() => {
        if (this.pending.delete(id)) rej(new Error("RPC timeout: " + method));
      }, timeoutMs);
      this.pending.set(id, {
        res: (v) => { clearTimeout(t); res(v); },
        rej: (e) => { clearTimeout(t); rej(e); }
      });
      ws.send(JSON.stringify({ type: "req", id, method, params }));
    });
  }

  async req(method, params, timeoutMs = 15000) {
    await this.connect();
    return this._sendRaw(this.ws, method, params, timeoutMs);
  }

  async resolveNode(hint) {
    const st = await this.req("node.list", {});
    const nodes = st.nodes || [];
    const hit = nodes.find((n) =>
      n.connected !== false &&
      (hint ? (n.nodeId === hint || n.displayName === hint || n.name === hint) : (n.commands || []).includes("ui.events"))
    );
    if (!hit) throw new Error("Connected Eyrie node not found" + (hint ? " (" + hint + ")" : ""));
    return hit.nodeId;
  }

  async invoke(nodeId, command, params, timeoutMs = 15000) {
    const res = await this.req("node.invoke", {
      nodeId,
      command,
      params,
      timeoutMs,
      idempotencyKey: "og-" + command + "-" + Date.now() + "-" + randomBytes(4).toString("hex")
    }, timeoutMs + 2000);
    if (!res || res.ok === false) {
      throw new Error(res?.error?.message || res?.error || command + " failed");
    }
    return res.payload ?? (res.payloadJSON ? JSON.parse(res.payloadJSON) : {});
  }
}

class CliGatewayClient {
  async resolveNode(hint) { return hint || "Eyrie"; }
  async invoke(nodeId, command, params, timeoutMs = 15000) {
    const { stdout } = await execFileAsync(
      "openclaw",
      ["nodes", "invoke", "--node", nodeId, "--command", command, "--params", JSON.stringify(params), "--json"],
      { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 }
    );
    const idx = stdout.indexOf("{");
    const parsed = idx >= 0 ? JSON.parse(stdout.slice(idx)) : {};
    if (!parsed || parsed.ok === false) {
      throw new Error(parsed?.error?.message || parsed?.error || command + " failed");
    }
    return parsed.payload ?? (parsed.payloadJSON ? JSON.parse(parsed.payloadJSON) : {});
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.tokenFile) {
    console.error("Usage: eyrie-gateway-handler.mjs --bridge http://127.0.0.1:18991 --token-file /path/to/token [--node Eyrie]");
    process.exit(2);
  }
  const bridgeToken = readFileSync(opts.tokenFile, "utf8").trim();
  const baseUrl = opts.bridge.replace(/\/+$/, "");
  const conn = resolveGatewayConn(opts);
  const gw = conn.token ? new PersistentGatewayClient(conn) : new CliGatewayClient();
  const pollMs = conn.token ? opts.pollMs : Math.max(800, opts.pollMs);

  let nodeId = await gw.resolveNode(opts.node);
  console.log("EYRIE_HANDLER_CONNECTED transport=" + (conn.token ? "ws" : "cli") + " node=" + nodeId.slice(0, 12) + " bridge=" + baseUrl);

  async function pushToPhone(payload) {
    try {
      await gw.invoke(nodeId, "module.send", { instance: opts.instance, payload }, 10000);
    } catch (err) {
      if (!/not showing|UNAVAILABLE/i.test(String(err.message || ""))) {
        console.error("module.send err:", err.message);
      }
    }
  }

  // Push initial state immediately
  try {
    const r = await fetch(baseUrl + "/api/state", { headers: { "X-OpenShell-Guard-Token": bridgeToken } });
    if (r.ok) {
      const st = await r.json();
      await pushToPhone({ type: "state", state: st });
      console.log("INITIAL_STATE_PUSHED sandbox=" + st.sandbox + " pending=" + (st.pending ? st.pending.length : "null"));
    }
  } catch (err) {
    console.error("initial state err:", err.message);
  }

  // Background SSE subscriber -> pushes bridge state changes to phone immediately
  (async () => {
    while (true) {
      try {
        const resp = await fetch(baseUrl + "/api/events", {
          headers: { "X-OpenShell-Guard-Token": bridgeToken, Accept: "text/event-stream" }
        });
        if (!resp.ok || !resp.body) throw new Error("SSE HTTP " + resp.status);
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const frames = buf.split("\n\n");
          buf = frames.pop() || "";
          for (const frame of frames) {
            const line = frame.split("\n").find((l) => l.startsWith("data: "));
            if (!line) continue;
            try { await pushToPhone({ type: "state", state: JSON.parse(line.slice(6)) }); } catch {}
          }
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 1000));
    }
  })();

  // Fast persistent-WS ui.events poll loop (~15 ms RPC)
  const initEv = await gw.invoke(nodeId, "ui.events", { since: 0, limit: 200 }).catch(() => ({ seq: 0 }));
  let seq = Number(initEv?.seq || 0);

  while (true) {
    try {
      const ev = await gw.invoke(nodeId, "ui.events", { since: seq, limit: 50 }, 8000);
      const items = ev?.events || [];
      if (typeof ev?.seq === "number" && ev.seq > seq) seq = ev.seq;
      for (const item of items) {
        if (item.module === "openshell-guard" && item.event === "openshell.action") {
          const t0 = Date.now();
          try {
            const resp = await fetch(baseUrl + "/api/action", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-OpenShell-Guard-Token": bridgeToken
              },
              body: JSON.stringify(item.data || {})
            });
            const data = await resp.json();
            await pushToPhone({
              type: "result",
              ok: Boolean(data.ok),
              detail: data.detail,
              error: data.error,
              state: data.state
            });
            console.log("ACTION_DONE action=" + (item.data?.action || "?") + " ok=" + Boolean(data.ok) + " ms=" + (Date.now() - t0));
          } catch (err) {
            await pushToPhone({ type: "result", ok: false, error: String(err.message || err) });
            console.error("ACTION_ERR:", err.message);
          }
        }
      }
    } catch (err) {
      console.error("poll err:", err.message);
      await new Promise((r) => setTimeout(r, 1000));
      try { nodeId = await gw.resolveNode(opts.node); } catch {}
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
