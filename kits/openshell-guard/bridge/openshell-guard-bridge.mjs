#!/usr/bin/env node
/**
 * OpenShell Guard Bridge — Host-side authenticated operator bridge for NVIDIA OpenShell.
 * Zero external dependencies (Node 22+).
 *
 * Security model:
 * - Runs exclusively on the trusted host outside any sandbox (never inside OpenShell).
 * - Binds to 127.0.0.1 only; rejects mismatched Host/Origin headers (anti-DNS-rebinding / anti-CSRF).
 * - Requires an ephemeral 256-bit operator capability token in X-OpenShell-Guard-Token for all /api/*
 *   endpoints (including authenticated SSE stream via fetch — never in URL query strings or logs).
 * - Executes the openshell CLI via execFile with fixed argument arrays (no shell) and strips
 *   OPENSHELL_GATEWAY_INSECURE from child env unless explicitly opted in via --gateway-insecure.
 * - Accepts only opaque native proposal IDs (chunk UUIDs) bound to the reviewed candidate hash,
 *   verified non-provider rule names, or attached provider names resolved against live OpenShell state.
 * - Serializes mutations per sandbox so concurrent desktop/Android taps cannot race.
 * - Never substitutes empty arrays for failed CLI queries: unavailable sources are represented as null.
 */
import { execFile } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import http from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const KIT_DIR = resolve(__dirname, "..");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
const RULE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const CANDIDATE_RE = /^[0-9a-f]{6,64}$/i;

// --- Pure parsers for openshell v0.1.12 CLI output (exported for unit tests) ---

function stripAnsiAndWarnings(raw) {
  return String(raw || "")
    .replace(/\x1b\[[0-9;]*m/g, "")
    .split(/\r?\n/)
    .filter((line) => !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z\s+(WARN|INFO|DEBUG|TRACE)\s+openshell_/.test(line))
    .join("\n");
}

export function parseRuleChunks(raw) {
  const clean = stripAnsiAndWarnings(raw);
  if (/No network rules for sandbox/i.test(clean)) return [];
  const chunks = [];
  let cur = null;
  for (const line of clean.split("\n")) {
    const m = line.match(/^\s+([A-Za-z][A-Za-z0-9 _-]*):\s*(.*)$/);
    if (!m) continue;
    const key = m[1].trim().toLowerCase();
    const val = m[2].trim();
    if (key === "chunk") {
      if (cur && cur.chunkId) chunks.push(cur);
      cur = {
        chunkId: val,
        status: "",
        rule: "",
        binary: "",
        confidence: "",
        rationale: "",
        prover: "",
        candidate: "",
        endpoints: [],
        binaries: []
      };
      continue;
    }
    if (!cur) continue;
    if (key === "status") cur.status = val;
    else if (key === "rule") cur.rule = val;
    else if (key === "binary") cur.binary = val;
    else if (key === "confidence") cur.confidence = val;
    else if (key === "rationale") cur.rationale = val;
    else if (key === "prover") cur.prover = val;
    else if (key === "candidate") cur.candidate = val;
    else if (key === "endpoints") {
      if (val) cur.endpoints.push(val);
    } else if (key === "binaries") {
      if (val) cur.binaries.push(...val.split(/,\s*/).filter(Boolean));
    }
  }
  if (cur && cur.chunkId) chunks.push(cur);
  return chunks;
}

export function parseRuleHistory(raw) {
  const clean = stripAnsiAndWarnings(raw);
  const items = [];
  for (const line of clean.split("\n")) {
    const m = line.match(/^\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})\s+(\w+)\s+\[([0-9a-f-]+)\]\s+(.*)$/i);
    if (m) {
      items.push({
        timestamp: m[1],
        action: m[2].toLowerCase(),
        shortId: m[3],
        detail: m[4].trim()
      });
    }
  }
  return items.reverse();
}

export function parsePolicySummary(raw) {
  const clean = stripAnsiAndWarnings(raw);
  const out = { version: "", hash: "", status: "", source: "", configRev: "", yaml: "" };
  const lines = clean.split("\n");
  let yamlStart = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^Policy:\s*$/i.test(line.trim()) || /^version:\s*\d+/.test(line.trim())) {
      yamlStart = /^Policy:/i.test(line.trim()) ? i + 1 : i;
      break;
    }
    const m = line.match(/^([A-Za-z ]+):\s+(.+)$/);
    if (!m) continue;
    const k = m[1].trim().toLowerCase();
    const v = m[2].trim();
    if (k === "version") out.version = v;
    else if (k === "hash") out.hash = v;
    else if (k === "status") out.status = v;
    else if (k === "source") out.source = v;
    else if (k === "config rev") out.configRev = v;
  }
  if (yamlStart >= 0) {
    out.yaml = lines.slice(yamlStart).join("\n").trim();
  }
  return out;
}

export function parsePolicyRulesFromYaml(yamlText) {
  const rules = [];
  if (!yamlText) return rules;
  const lines = yamlText.split(/\r?\n/);
  let inNet = false;
  let netIndent = -1;
  let curRule = null;
  let ruleIndent = -1;
  for (const line of lines) {
    if (/^\s*$/.test(line) || /^\s*#/.test(line)) continue;
    const indent = line.match(/^(\s*)/)[1].length;
    const trimmed = line.trim();
    if (!inNet) {
      if (trimmed === "network_policies:" || trimmed.startsWith("network_policies:")) {
        if (trimmed === "network_policies: {}") return [];
        inNet = true;
        netIndent = indent;
      }
      continue;
    }
    if (indent <= netIndent) break;
    if (ruleIndent === -1 || indent === ruleIndent) {
      const rm = trimmed.match(/^([a-zA-Z0-9_-]+):\s*$/);
      if (rm) {
        if (curRule) rules.push(curRule);
        ruleIndent = indent;
        curRule = { name: rm[1], endpoints: [], binaries: [] };
        continue;
      }
    }
    if (!curRule) continue;
    const hm = trimmed.match(/^-\s*host:\s*(.+)$/) || trimmed.match(/^host:\s*(.+)$/);
    if (hm) curRule.endpoints.push({ host: hm[1].trim(), port: "", access: "", protocol: "" });
    const pm = trimmed.match(/^port:\s*(\d+)$/);
    if (pm && curRule.endpoints.length) curRule.endpoints[curRule.endpoints.length - 1].port = pm[1];
    const am = trimmed.match(/^access:\s*(.+)$/);
    if (am && curRule.endpoints.length) curRule.endpoints[curRule.endpoints.length - 1].access = am[1].trim();
    const prm = trimmed.match(/^protocol:\s*(.+)$/);
    if (prm && curRule.endpoints.length) curRule.endpoints[curRule.endpoints.length - 1].protocol = prm[1].trim();
    const bm = trimmed.match(/^-\s*path:\s*(.+)$/) || trimmed.match(/^path:\s*(.+)$/);
    if (bm && !trimmed.startsWith("path: /api")) curRule.binaries.push(bm[1].trim());
  }
  if (curRule) rules.push(curRule);
  return rules;
}

export function parseProviders(raw) {
  const clean = stripAnsiAndWarnings(raw);
  const lines = clean.split("\n").map((l) => l.trim()).filter(Boolean);
  const providers = [];
  for (const line of lines) {
    if (/^NAME\s+TYPE/i.test(line) || /^No providers/i.test(line)) continue;
    const cols = line.split(/\s{2,}/);
    if (cols.length >= 2 && SAFE_NAME_RE.test(cols[0])) {
      providers.push({
        name: cols[0],
        type: cols[1],
        credentialKeys: Number(cols[2] || 0),
        configKeys: Number(cols[3] || 0)
      });
    }
  }
  return providers;
}

function destRuleSlug(destination) {
  return "allow_" + String(destination || "").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").toLowerCase();
}

export function parseRecentDenials(raw, pendingHostPorts = new Set(), historyItems = null) {
  const clean = stripAnsiAndWarnings(raw);
  const denials = [];
  const seen = new Set();
  const historyAvailable = Array.isArray(historyItems);
  const histBySlug = new Map();
  if (historyAvailable) {
    for (const h of historyItems) {
      const rm = String(h.detail || "").match(/Rule '([^']+)'/);
      if (rm && !histBySlug.has(rm[1])) {
        histBySlug.set(rm[1], h.action);
      }
    }
  }
  for (const line of clean.split("\n")) {
    const m = line.match(/\[([0-9.]+)\].*NET:OPEN\s+\[(\w+)\]\s+DENIED\s+([^\s(]+)(?:\(\d+\))?\s*->\s*([^\s]+)(?:\s+\[([^\]]+)\])?(?:\s+\[reason:([^\]]+)\])?/);
    if (!m) continue;
    const ts = Number(m[1]);
    const severity = m[2];
    const binary = m[3];
    const destination = m[4];
    const engine = m[5] || "opa";
    const reason = m[6] || "policy_denied";
    const dedupKey = binary + "|" + destination + "|" + reason;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    const slug = destRuleSlug(destination);
    let proposalStatus = historyAvailable ? "unmatched" : "unknown";
    if (pendingHostPorts.has(destination)) proposalStatus = "pending";
    else if (historyAvailable && histBySlug.has(slug)) proposalStatus = histBySlug.get(slug);
    const isImds = destination.startsWith("169.254.169.254:") || destination.startsWith("fd00:ec2::254");
    denials.push({
      id: dedupKey,
      timestamp: Number.isFinite(ts) ? new Date(ts * 1000).toISOString() : "",
      severity,
      binary,
      destination,
      engine,
      reason,
      proposalStatus,
      classification: isImds ? "Cloud Metadata / IMDS" : "Historical Network Denial",
      approvable: false
    });
  }
  return denials.reverse().slice(0, 20);
}

export function buildInspectionSnapshot({
  sandbox,
  gateway,
  pendingRes,
  histRes,
  polMetaRes,
  polFullRes,
  provRes,
  logsRes
}) {
  const sources = {
    pending: Boolean(pendingRes && pendingRes.ok),
    history: Boolean(histRes && histRes.ok),
    policy: Boolean(polMetaRes && polMetaRes.ok),
    policyFull: Boolean(polFullRes && polFullRes.ok),
    providers: Boolean(provRes && provRes.ok),
    denials: Boolean(logsRes && logsRes.ok)
  };
  const errors = [];
  for (const [name, res] of [
    ["pending", pendingRes],
    ["policy", polMetaRes],
    ["policyFull", polFullRes],
    ["providers", provRes],
    ["denials", logsRes],
    ["history", histRes]
  ]) {
    if (!res || !res.ok) {
      const msg = stripAnsiAndWarnings((res && (res.stderr || res.stdout)) || "query failed").trim().slice(0, 180);
      errors.push(name + ": " + (msg || "unavailable"));
    }
  }

  const connected = sources.pending && sources.policy;
  const pending = sources.pending ? parseRuleChunks(pendingRes.stdout) : null;
  const pendingEndpoints = new Set();
  for (const p of pending || []) {
    for (const ep of p.endpoints) {
      const hostPort = ep.split(/\s+/)[0];
      if (hostPort) pendingEndpoints.add(hostPort);
    }
  }
  const fullHistory = sources.history ? parseRuleHistory(histRes.stdout) : null;
  const history = fullHistory ? fullHistory.slice(0, 25) : null;
  const policy = sources.policy ? parsePolicySummary(polMetaRes.stdout) : null;
  let activeRules = null;
  if (sources.policyFull) {
    const fullSummary = parsePolicySummary(polFullRes.stdout);
    if (policy && fullSummary.yaml) policy.yaml = fullSummary.yaml;
    activeRules = parsePolicyRulesFromYaml(fullSummary.yaml || stripAnsiAndWarnings(polFullRes.stdout));
  }
  const providers = sources.providers ? parseProviders(provRes.stdout) : null;
  const denials = sources.denials ? parseRecentDenials(logsRes.stdout, pendingEndpoints, fullHistory) : null;

  return {
    demoMode: false,
    connected,
    partial: connected && errors.length > 0,
    sources,
    error: errors.length ? errors[0] : "",
    errors,
    sandbox,
    gateway,
    updatedAt: new Date().toISOString(),
    policy,
    activeRules,
    pending,
    denials,
    history,
    providers
  };
}

// --- OpenShell CLI runner (strict execFile, zero shell) ---

class OpenShellClient {
  constructor(opts) {
    this.bin = opts.openshellBin || "openshell";
    this.gateway = opts.gateway || "";
    this.gatewayEndpoint = opts.gatewayEndpoint || "";
    this.gatewayInsecure = Boolean(opts.gatewayInsecure);
    this.workspace = opts.workspace || "";
    this.sandbox = opts.sandbox || "";
    this.timeoutMs = opts.timeoutMs || 30000;
  }

  baseArgs() {
    const args = ["--color", "never"];
    if (this.gateway) args.push("--gateway", this.gateway);
    if (this.gatewayEndpoint) args.push("--gateway-endpoint", this.gatewayEndpoint);
    if (this.gatewayInsecure) args.push("--gateway-insecure");
    if (this.workspace) args.push("--workspace", this.workspace);
    return args;
  }

  childEnv() {
    const env = { ...process.env, NO_COLOR: "1" };
    if (!this.gatewayInsecure) {
      delete env.OPENSHELL_GATEWAY_INSECURE;
    }
    return env;
  }

  async run(subArgs, timeoutMs = this.timeoutMs) {
    const args = [...this.baseArgs(), ...subArgs];
    try {
      const { stdout, stderr } = await execFileAsync(this.bin, args, {
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        env: this.childEnv()
      });
      return { ok: true, stdout: String(stdout || ""), stderr: String(stderr || "") };
    } catch (err) {
      return {
        ok: false,
        code: err.code ?? 1,
        stdout: String(err.stdout || ""),
        stderr: String(err.stderr || err.message || "command failed")
      };
    }
  }

  async inspectState() {
    const sb = this.sandbox;
    if (!SAFE_NAME_RE.test(sb)) {
      throw new Error("Invalid sandbox name configured");
    }
    const [pendingRes, histRes, polMetaRes, polFullRes, provRes, logsRes] = await Promise.all([
      this.run(["rule", "get", sb, "--status", "pending"], 15000),
      this.run(["rule", "history", sb], 15000),
      this.run(["policy", "get", sb], 15000),
      this.run(["policy", "get", sb, "--full"], 15000),
      this.run(["sandbox", "provider", "list", sb], 15000),
      this.run(["logs", sb, "--source", "sandbox", "-n", "120"], 15000)
    ]);

    return buildInspectionSnapshot({
      sandbox: sb,
      gateway: this.gateway || this.gatewayEndpoint || "active-default",
      pendingRes,
      histRes,
      polMetaRes,
      polFullRes,
      provRes,
      logsRes
    });
  }

  async approveChunk(chunkId, expectedCandidate) {
    if (!UUID_RE.test(chunkId)) throw new Error("Invalid proposal chunk ID");
    if (!expectedCandidate || !CANDIDATE_RE.test(expectedCandidate)) {
      throw new Error("Reviewed candidate fingerprint is required for approval");
    }
    const fresh = await this.run(["rule", "get", this.sandbox, "--status", "pending"], 15000);
    if (!fresh.ok) throw new Error("Unable to verify pending proposals before approval");
    const chunks = parseRuleChunks(fresh.stdout);
    const target = chunks.find((c) => c.chunkId.toLowerCase() === chunkId.toLowerCase());
    if (!target) {
      throw new Error("Proposal is no longer pending (already decided or superseded — refresh to review)");
    }
    if (!target.candidate || !CANDIDATE_RE.test(target.candidate)) {
      throw new Error("Fresh proposal is missing a verifiable candidate fingerprint — refusing approval");
    }
    if (target.candidate.toLowerCase() !== expectedCandidate.toLowerCase()) {
      throw new Error("Proposal candidate changed since preview — refresh and review again");
    }
    const res = await this.run(["rule", "approve", this.sandbox, "--chunk-id", target.chunkId], 30000);
    if (!res.ok) {
      throw new Error(stripAnsiAndWarnings(res.stderr || res.stdout).trim() || "Approval rejected by OpenShell");
    }
    return { detail: stripAnsiAndWarnings(res.stdout).trim(), ruleName: target.rule || "" };
  }

  async rejectChunk(chunkId, reason) {
    if (!UUID_RE.test(chunkId)) throw new Error("Invalid proposal chunk ID");
    const fresh = await this.run(["rule", "get", this.sandbox, "--status", "pending"], 15000);
    if (!fresh.ok) throw new Error("Unable to verify pending proposals before rejection");
    const chunks = parseRuleChunks(fresh.stdout);
    const target = chunks.find((c) => c.chunkId.toLowerCase() === chunkId.toLowerCase());
    if (!target) {
      throw new Error("Proposal is no longer pending");
    }
    const cleanReason = String(reason || "Rejected by operator").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
    const res = await this.run(
      ["rule", "reject", this.sandbox, "--chunk-id", target.chunkId, "--reason", cleanReason],
      30000
    );
    if (!res.ok) {
      throw new Error(stripAnsiAndWarnings(res.stderr || res.stdout).trim() || "Reject failed");
    }
    return stripAnsiAndWarnings(res.stdout).trim();
  }

  async revokeRule(ruleName) {
    if (!RULE_NAME_RE.test(ruleName)) throw new Error("Invalid rule name");
    if (ruleName.startsWith("_provider_")) {
      throw new Error("Provider-managed rule: detach the provider in Vault instead");
    }
    const polRes = await this.run(["policy", "get", this.sandbox, "--full"], 15000);
    if (!polRes.ok) throw new Error("Unable to verify active rules before revoke");
    const currentRules = parsePolicyRulesFromYaml(
      parsePolicySummary(polRes.stdout).yaml || stripAnsiAndWarnings(polRes.stdout)
    );
    if (!currentRules.some((r) => r.name === ruleName)) {
      throw new Error("Rule is not present in the effective policy");
    }
    const res = await this.run(
      ["policy", "update", this.sandbox, "--remove-rule", ruleName, "--wait"],
      45000
    );
    if (!res.ok) {
      throw new Error(stripAnsiAndWarnings(res.stderr || res.stdout).trim() || "Revoke failed");
    }
    return stripAnsiAndWarnings(res.stdout).trim();
  }

  async detachProvider(providerName) {
    if (!SAFE_NAME_RE.test(providerName)) throw new Error("Invalid provider name");
    const provRes = await this.run(["sandbox", "provider", "list", this.sandbox], 15000);
    if (!provRes.ok) throw new Error("Unable to verify attached providers");
    const attached = parseProviders(provRes.stdout);
    if (!attached.some((p) => p.name === providerName)) {
      throw new Error("Provider is not attached to this sandbox");
    }
    const res = await this.run(
      ["sandbox", "provider", "detach", this.sandbox, providerName, "--wait"],
      45000
    );
    if (!res.ok) {
      throw new Error(stripAnsiAndWarnings(res.stderr || res.stdout).trim() || "Provider detach failed");
    }
    return stripAnsiAndWarnings(res.stdout).trim();
  }
}

// --- Demo state simulator (explicit --demo opt-in only) ---

function createDemoClient(sandboxName) {
  const state = {
    demoMode: true,
    connected: true,
    partial: false,
    sources: { pending: true, history: true, policy: true, policyFull: true, providers: true, denials: true },
    error: "",
    errors: [],
    sandbox: sandboxName || "openclaw-demo",
    gateway: "preview-simulator",
    updatedAt: new Date().toISOString(),
    policy: { version: "1", hash: "10d52285a2897265", status: "Effective", source: "sandbox", configRev: "1", yaml: "" },
    activeRules: [],
    pending: [
      {
        chunkId: "96f778cc-c6a4-4aaf-899a-f78a1343a216",
        status: "pending",
        rule: "allow_api_github_com_443",
        binary: "/usr/bin/curl",
        confidence: "65%",
        rationale: "Allow curl to connect to api.github.com:443 (HTTPS).",
        prover: "prover: no new findings",
        candidate: "689f4f46ab67",
        endpoints: ["api.github.com:443 [L4, no HTTP method/path filter]"],
        binaries: ["/usr/bin/curl"]
      }
    ],
    denials: [
      {
        id: "imds-demo",
        timestamp: new Date().toISOString(),
        severity: "MED",
        binary: "/usr/bin/curl",
        destination: "169.254.169.254:80",
        engine: "policy:- engine:opa",
        reason: "transparent_tcp_policy_denied",
        proposalStatus: "unmatched",
        classification: "Cloud Metadata / IMDS",
        approvable: false
      }
    ],
    history: [
      {
        timestamp: new Date().toISOString().slice(0, 19).replace("T", " "),
        action: "proposed",
        shortId: "96f778cc",
        detail: "Rule 'allow_api_github_com_443' proposed (confidence: 65%)"
      }
    ],
    providers: [
      { name: "openrouter-guard", type: "openrouter-guard", credentialKeys: 1, configKeys: 0 }
    ]
  };
  return {
    async inspectState() {
      state.updatedAt = new Date().toISOString();
      return structuredClone(state);
    },
    async approveChunk(chunkId, expectedCandidate) {
      if (!UUID_RE.test(chunkId)) throw new Error("Invalid proposal chunk ID");
      if (!expectedCandidate || !CANDIDATE_RE.test(expectedCandidate)) {
        throw new Error("Reviewed candidate fingerprint is required for approval");
      }
      const idx = state.pending.findIndex((p) => p.chunkId === chunkId);
      if (idx < 0) throw new Error("Proposal is no longer pending");
      const p = state.pending[idx];
      if (!p.candidate || !CANDIDATE_RE.test(p.candidate)) {
        throw new Error("Fresh proposal is missing a verifiable candidate fingerprint");
      }
      if (p.candidate.toLowerCase() !== expectedCandidate.toLowerCase()) {
        throw new Error("Proposal candidate changed since preview — refresh and review again");
      }
      state.pending.splice(idx, 1);
      state.policy.version = String(Number(state.policy.version) + 1);
      state.activeRules.push({
        name: p.rule,
        endpoints: [{ host: "api.github.com", port: "443", access: "L4 (no HTTP method/path filter)", protocol: "tcp" }],
        binaries: p.binaries
      });
      state.history.unshift({
        timestamp: new Date().toISOString().slice(0, 19).replace("T", " "),
        action: "approved",
        shortId: chunkId.slice(0, 8),
        detail: "Rule '" + p.rule + "' approved"
      });
      return { detail: "OK Chunk approved. Policy version: " + state.policy.version, ruleName: p.rule };
    },
    async rejectChunk(chunkId, reason) {
      const idx = state.pending.findIndex((p) => p.chunkId === chunkId);
      if (idx < 0) throw new Error("Proposal is no longer pending");
      const [p] = state.pending.splice(idx, 1);
      state.history.unshift({
        timestamp: new Date().toISOString().slice(0, 19).replace("T", " "),
        action: "rejected",
        shortId: chunkId.slice(0, 8),
        detail: "Rule '" + p.rule + "' rejected: " + (reason || "operator")
      });
      return "OK Chunk rejected.";
    },
    async revokeRule(ruleName) {
      if (String(ruleName).startsWith("_provider_")) {
        throw new Error("Provider-managed rule: detach the provider in Vault instead");
      }
      const idx = state.activeRules.findIndex((r) => r.name === ruleName);
      if (idx < 0) throw new Error("Rule not found in effective policy");
      state.activeRules.splice(idx, 1);
      state.policy.version = String(Number(state.policy.version) + 1);
      return "Policy version " + state.policy.version + " loaded";
    },
    async detachProvider(providerName) {
      const idx = state.providers.findIndex((p) => p.name === providerName);
      if (idx < 0) throw new Error("Provider not attached");
      state.providers.splice(idx, 1);
      return state.sandbox + " / " + providerName + ": revoked";
    }
  };
}

// --- HTTP Server ---

function constantTimeTokenMatch(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function parseCliArgs(argv) {
  const opts = {
    port: 18991,
    sandbox: process.env.OPENSHELL_SANDBOX || "",
    gateway: process.env.OPENSHELL_GATEWAY || "",
    gatewayEndpoint: process.env.OPENSHELL_GATEWAY_ENDPOINT || "",
    gatewayInsecure: false,
    workspace: process.env.OPENSHELL_WORKSPACE || "",
    openshellBin: process.env.OPENSHELL_BIN || "openshell",
    pollMs: 2500,
    demo: false,
    tokenFile: process.env.OPENSHELL_GUARD_TOKEN_FILE || "",
    leasesFile: process.env.OPENSHELL_GUARD_LEASES_FILE || ""
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--demo") opts.demo = true;
    else if (a === "--gateway-insecure") opts.gatewayInsecure = true;
    else if (a === "--port") opts.port = Number(argv[++i]);
    else if (a === "--sandbox") opts.sandbox = argv[++i];
    else if (a === "--gateway") opts.gateway = argv[++i];
    else if (a === "--gateway-endpoint") opts.gatewayEndpoint = argv[++i];
    else if (a === "--workspace") opts.workspace = argv[++i];
    else if (a === "--openshell-bin") opts.openshellBin = argv[++i];
    else if (a === "--poll-ms") opts.pollMs = Math.max(1000, Number(argv[++i]));
    else if (a === "--token-file") opts.tokenFile = argv[++i];
    else if (a === "--leases-file") opts.leasesFile = argv[++i];
  }
  return opts;
}

export function startBridgeServer(opts) {
  const token = randomBytes(32).toString("hex");
  if (opts.tokenFile) {
    writeFileSync(opts.tokenFile, token + "\n", { mode: 0o600 });
    chmodSync(opts.tokenFile, 0o600);
  }
  const client = opts.demo ? createDemoClient(opts.sandbox) : new OpenShellClient(opts);
  const sseClients = new Set();
  const leases = new Map();
  let lastState = null;
  let lastHash = "";
  let mutationChain = Promise.resolve();

  function withSandboxLock(fn) {
    const next = mutationChain.then(fn, fn);
    mutationChain = next.catch(() => {});
    return next;
  }

  function broadcast(state) {
    const payload = "event: state\ndata: " + JSON.stringify(state) + "\n\n";
    for (const res of sseClients) {
      try {
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  const leasesFile = opts.leasesFile || "";

  function persistLeases() {
    if (!leasesFile) return;
    const obj = {};
    for (const [ruleName, l] of leases.entries()) {
      obj[ruleName] = l.expiresAtMs;
    }
    const tmp = leasesFile + ".tmp." + process.pid;
    writeFileSync(tmp, JSON.stringify({ sandbox: opts.sandbox || "", leases: obj }, null, 2) + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, leasesFile);
  }

  function clearLease(ruleName) {
    const cur = leases.get(ruleName);
    if (cur) {
      clearTimeout(cur.timer);
      leases.delete(ruleName);
      persistLeases();
    }
  }

  function snapshotLeases() {
    const out = {};
    for (const [ruleName, l] of leases.entries()) {
      out[ruleName] = new Date(l.expiresAtMs).toISOString();
    }
    return out;
  }

  function scheduleLeaseAt(ruleName, expiresAtMs, shouldPersist = true) {
    if (!ruleName || !RULE_NAME_RE.test(ruleName) || ruleName.startsWith("_provider_")) return;
    const prev = leases.get(ruleName);
    if (prev) clearTimeout(prev.timer);
    const delayMs = Math.max(0, expiresAtMs - Date.now());
    const expire = () => {
      withSandboxLock(async () => {
        const cur = leases.get(ruleName);
        if (!cur || cur.expiresAtMs !== expiresAtMs) return;
        try {
          await client.revokeRule(ruleName);
          leases.delete(ruleName);
          persistLeases();
          await refreshState(true);
        } catch (err) {
          if (/not present|not found/i.test(String(err.message || ""))) {
            leases.delete(ruleName);
            persistLeases();
            await refreshState(true);
          } else {
            const retryTimer = setTimeout(expire, 5000);
            retryTimer.unref();
            leases.set(ruleName, { ruleName, expiresAtMs, timer: retryTimer });
          }
        }
      }).catch(() => {});
    };
    const timer = setTimeout(expire, delayMs);
    timer.unref();
    leases.set(ruleName, { ruleName, expiresAtMs, timer });
    if (shouldPersist) persistLeases();
  }

  function scheduleLease(ruleName, ttlMs) {
    scheduleLeaseAt(ruleName, Date.now() + ttlMs, true);
  }

  function restorePersistedLeases() {
    if (!leasesFile || !existsSync(leasesFile)) return;
    try {
      const raw = JSON.parse(readFileSync(leasesFile, "utf8"));
      if (raw && raw.sandbox && opts.sandbox && raw.sandbox !== opts.sandbox) return;
      const entries = Object.entries((raw && raw.leases) || {});
      for (const [ruleName, exp] of entries) {
        const expMs = Number(exp);
        if (RULE_NAME_RE.test(ruleName) && !ruleName.startsWith("_provider_") && Number.isFinite(expMs)) {
          scheduleLeaseAt(ruleName, expMs, false);
        }
      }
    } catch {}
  }

  async function refreshState(forceBroadcast = false) {
    const st = await client.inspectState();
    st.leases = snapshotLeases();
    lastState = st;
    const h = JSON.stringify({
      c: st.connected,
      pa: st.partial,
      v: st.policy?.version,
      p: st.pending,
      r: st.activeRules,
      d: st.denials,
      pr: st.providers,
      hi: st.history?.length,
      ls: st.leases
    });
    if (forceBroadcast || h !== lastHash) {
      lastHash = h;
      broadcast(st);
    }
    return st;
  }

  const allowedHosts = new Set(["127.0.0.1:" + opts.port, "localhost:" + opts.port]);
  const allowedOrigins = new Set(["http://127.0.0.1:" + opts.port, "http://localhost:" + opts.port]);

  function checkHost(req) {
    const host = String(req.headers.host || "").toLowerCase();
    return allowedHosts.has(host);
  }

  function checkOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    return allowedOrigins.has(String(origin).toLowerCase());
  }

  function checkAuth(req) {
    const hdr = req.headers["x-openshell-guard-token"];
    return constantTimeTokenMatch(String(hdr || ""), token);
  }

  function sendJson(res, status, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });
    res.end(body);
  }

  function readJsonBody(req) {
    return new Promise((resolveBody, rejectBody) => {
      let bytes = 0;
      const chunks = [];
      req.on("data", (c) => {
        bytes += c.length;
        if (bytes > 16384) {
          req.destroy();
          rejectBody(new Error("Request body too large"));
          return;
        }
        chunks.push(c);
      });
      req.on("end", () => {
        try {
          resolveBody(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
        } catch {
          rejectBody(new Error("Invalid JSON body"));
        }
      });
      req.on("error", rejectBody);
    });
  }

  const desktopHtmlPath = join(KIT_DIR, "desktop", "index.html");
  const kitJsPath = join(KIT_DIR, "index.js");

  const server = http.createServer(async (req, res) => {
    if (!checkHost(req)) {
      sendJson(res, 403, { error: "Forbidden host header" });
      return;
    }
    const url = new URL(req.url || "/", "http://127.0.0.1:" + opts.port);

    if (req.method === "GET" && url.pathname === "/") {
      const html = readFileSync(desktopHtmlPath, "utf8").replace(
        "__OPENSHELL_GUARD_TOKEN__",
        token
      );
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
        "X-Frame-Options": "DENY",
        "X-Content-Type-Options": "nosniff"
      });
      res.end(html);
      return;
    }

    if (req.method === "GET" && url.pathname === "/kit/index.js") {
      const js = readFileSync(kitJsPath, "utf8");
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      res.end(js);
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      if (!checkAuth(req)) {
        sendJson(res, 401, { error: "Unauthorized" });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/state") {
        try {
          const st = await refreshState(false);
          sendJson(res, 200, st);
        } catch (err) {
          sendJson(res, 500, { error: err.message || "State inspection failed" });
        }
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store",
          "Connection": "keep-alive",
          "X-Content-Type-Options": "nosniff"
        });
        sseClients.add(res);
        if (lastState) {
          res.write("event: state\ndata: " + JSON.stringify(lastState) + "\n\n");
        }
        req.on("close", () => sseClients.delete(res));
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/action") {
        if (!checkOrigin(req)) {
          sendJson(res, 403, { error: "Forbidden origin" });
          return;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, 400, { error: err.message });
          return;
        }
        const action = String(body.action || "");
        try {
          const result = await withSandboxLock(async () => {
            let detail = "";
            if (action === "approve") {
              const rawTtl = body.ttlSeconds === undefined || body.ttlSeconds === null ? 0 : Number(body.ttlSeconds);
              if (!Number.isFinite(rawTtl) || rawTtl < 0 || rawTtl > 3600) {
                throw new Error("ttlSeconds must be 0 (permanent) or between 1 and 3600 seconds");
              }
              const approved = await client.approveChunk(
                String(body.chunkId || ""),
                body.expectedCandidate ? String(body.expectedCandidate) : ""
              );
              detail = typeof approved === "string" ? approved : approved.detail;
              const approvedRule = typeof approved === "object" && approved ? approved.ruleName : "";
              if (rawTtl > 0 && approvedRule) {
                scheduleLease(approvedRule, Math.round(rawTtl * 1000));
                detail = "Allowed " + approvedRule + " for " + (rawTtl >= 60 ? Math.round(rawTtl / 60) + "m" : rawTtl + "s") + " (auto-revokes)";
              } else if (approvedRule) {
                clearLease(approvedRule);
                detail = "Whitelisted " + approvedRule + " (permanent until revoked)";
              }
            } else if (action === "reject") {
              detail = await client.rejectChunk(String(body.chunkId || ""), body.reason);
            } else if (action === "revoke") {
              const rName = String(body.ruleName || "");
              detail = await client.revokeRule(rName);
              clearLease(rName);
            } else if (action === "detach") {
              detail = await client.detachProvider(String(body.provider || ""));
            } else if (action === "refresh") {
              detail = "refreshed";
            } else {
              throw new Error("Unsupported action");
            }
            const state = await refreshState(true);
            return { ok: true, action, detail, state };
          });
          sendJson(res, 200, result);
        } catch (err) {
          sendJson(res, 409, { ok: false, error: err.message || "Action failed" });
        }
        return;
      }
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  });

  const pollTimer = setInterval(() => {
    refreshState(false).catch(() => {});
  }, opts.pollMs);
  pollTimer.unref();

  return new Promise((resolveStart, rejectStart) => {
    server.on("error", rejectStart);
    server.listen(opts.port, "127.0.0.1", async () => {
      const addr = server.address();
      const actualPort = typeof addr === "object" && addr ? addr.port : opts.port;
      allowedHosts.add("127.0.0.1:" + actualPort);
      allowedHosts.add("localhost:" + actualPort);
      allowedOrigins.add("http://127.0.0.1:" + actualPort);
      allowedOrigins.add("http://localhost:" + actualPort);
      restorePersistedLeases();
      await refreshState(false).catch(() => {});
      resolveStart({
        server,
        port: actualPort,
        token,
        close: () => {
          clearInterval(pollTimer);
          for (const l of leases.values()) clearTimeout(l.timer);
          leases.clear();
          for (const c of sseClients) c.end();
          sseClients.clear();
          return new Promise((r) => server.close(r));
        }
      });
    });
  });
}

if (import.meta.url === "file://" + process.argv[1]) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.demo && !opts.sandbox) {
    console.error("Usage: openshell-guard-bridge.mjs --sandbox <name> [--port 18991] [--gateway <name>] [--demo]");
    process.exit(2);
  }
  startBridgeServer(opts)
    .then(({ port }) => {
      console.log("OpenShell Guard listening on http://127.0.0.1:" + port + "/ (sandbox=" + (opts.sandbox || "openclaw-demo") + (opts.demo ? ", preview-mode" : "") + ")");
    })
    .catch((err) => {
      console.error("Failed to start OpenShell Guard bridge:", err.message || err);
      process.exit(1);
    });
}
