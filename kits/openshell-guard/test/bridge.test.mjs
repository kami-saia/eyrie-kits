import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildInspectionSnapshot,
  defaultLeasesFile,
  parsePolicyRulesFromYaml,
  parsePolicySummary,
  parseProviders,
  parseRecentDenials,
  parseRuleChunks,
  parseRuleHistory,
  pickOpenClawSandbox,
  startBridgeServer
} from "../bridge/openshell-guard-bridge.mjs";

const SAMPLE_PENDING = [
  "2026-12-17T07:18:13.224143Z  WARN openshell_sdk::transport: TLS certificate verification is disabled",
  "Network Rules:  (version 1, 1 chunk)",
  "",
  "  Chunk: f9a1603b-21fe-4bbb-95a7-eae57ecca11f",
  "  Status: pending",
  "  Rule: allow_api_github_com_443",
  "  Binary: /usr/bin/curl",
  "  Confidence: 65%",
  "  Rationale: Allow curl to connect to api.github.com:443 (HTTPS).",
  "  Prover: prover: no new findings",
  "  Candidate: 689f4f46ab67",
  "  Endpoints: api.github.com:443 [L4, no HTTP method/path filter]",
  "  Binaries: /usr/bin/curl"
].join("\n");

const SAMPLE_HISTORY = [
  "Rule History:",
  "",
  "  2026-12-17 07:19:57 proposed [96f778cc] Rule 'allow_api_github_com_443' proposed (confidence: 65%)",
  "  2026-12-17 07:20:07 approved [96f778cc] Rule 'allow_api_github_com_443' approved",
  "  2026-12-17 07:20:10 rejected [11223344] Rule 'allow_example_com_443' rejected"
].join("\n");

const SAMPLE_POLICY = [
  "Version:      2",
  "Hash:         294aa47bed5381747c74103613b258670e342e76ea9b88955a972ece32e72a75",
  "Status:       Effective",
  "Source:       sandbox",
  "Config rev:   14406907276821731895",
  "Policy:",
  "  version: 1",
  "  network_policies:",
  "    allow_github_zen:",
  "      endpoints:",
  "        - host: api.github.com",
  "          port: 443",
  "          protocol: rest",
  "          access: read-only",
  "      binaries:",
  "        - path: /usr/bin/curl"
].join("\n");

const SAMPLE_PROVIDERS = [
  "NAME               TYPE              CREDENTIAL_KEYS   CONFIG_KEYS",
  "openrouter-guard   openrouter-guard  1                 0"
].join("\n");

const SAMPLE_LOGS = [
  "[1797491744.315] [sandbox] [OCSF ] [ocsf] NET:OPEN [MED] DENIED /usr/bin/curl(61) -> api.github.com:443 [policy:- engine:opa] [reason:transparent_tcp_policy_denied]",
  "[1797491744.350] [sandbox] [OCSF ] [ocsf] NET:OPEN [MED] DENIED /usr/bin/curl(65) -> example.com:443 [policy:- engine:opa] [reason:transparent_tcp_policy_denied]",
  "[1797491744.389] [sandbox] [OCSF ] [ocsf] NET:OPEN [MED] DENIED /usr/bin/curl(69) -> 169.254.169.254:80 [policy:- engine:opa] [reason:transparent_tcp_policy_denied]"
].join("\n");

test("parsers handle real openshell v0.1.12 outputs and reconcile historical denials", () => {
  const chunks = parseRuleChunks(SAMPLE_PENDING);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].chunkId, "f9a1603b-21fe-4bbb-95a7-eae57ecca11f");
  assert.equal(chunks[0].candidate, "689f4f46ab67");
  assert.equal(chunks[0].prover, "prover: no new findings");

  const hist = parseRuleHistory(SAMPLE_HISTORY);
  assert.equal(hist.length, 3);
  assert.equal(hist[0].action, "rejected");

  const pol = parsePolicySummary(SAMPLE_POLICY);
  assert.equal(pol.version, "2");
  const rules = parsePolicyRulesFromYaml(pol.yaml);
  assert.equal(rules.length, 1);
  assert.equal(rules[0].name, "allow_github_zen");

  const provs = parseProviders(SAMPLE_PROVIDERS);
  assert.equal(provs.length, 1);

  // Reconcile historical denials: approved/rejected are NOT mislabeled as no_proposal
  const denials = parseRecentDenials(SAMPLE_LOGS, new Set(), hist);
  assert.equal(denials.length, 3);
  const byDest = Object.fromEntries(denials.map((d) => [d.destination, d]));
  assert.equal(byDest["api.github.com:443"].proposalStatus, "approved");
  assert.equal(byDest["example.com:443"].proposalStatus, "rejected");
  assert.equal(byDest["169.254.169.254:80"].proposalStatus, "unmatched");
  assert.equal(byDest["169.254.169.254:80"].classification, "Cloud Metadata / IMDS");

  const unknownDenials = parseRecentDenials(SAMPLE_LOGS, new Set(), null);
  assert.equal(unknownDenials.every((d) => d.proposalStatus === "unknown"), true);
});

test("buildInspectionSnapshot preserves null on partial CLI failures instead of fake empty arrays", () => {
  const partial = buildInspectionSnapshot({
    sandbox: "sb1",
    gateway: "gw",
    pendingRes: { ok: true, stdout: "No network rules for sandbox 'sb1'" },
    polMetaRes: { ok: true, stdout: "Version: 1\nStatus: Effective\nSource: sandbox" },
    polFullRes: { ok: false, stderr: "timeout" },
    provRes: { ok: false, stderr: "rpc error" },
    histRes: { ok: true, stdout: "" },
    logsRes: { ok: false, stderr: "logs closed" }
  });
  assert.equal(partial.connected, true);
  assert.equal(partial.partial, true);
  assert.deepEqual(partial.pending, []);
  assert.equal(partial.providers, null);
  assert.equal(partial.activeRules, null);
  assert.equal(partial.denials, null);

  const disconnected = buildInspectionSnapshot({
    sandbox: "sb1",
    gateway: "gw",
    pendingRes: { ok: false, stderr: "gateway down" },
    polMetaRes: { ok: true, stdout: "Version: 1" },
    polFullRes: { ok: false, stderr: "gateway down" },
    provRes: { ok: false, stderr: "gateway down" },
    histRes: { ok: false, stderr: "gateway down" },
    logsRes: { ok: false, stderr: "gateway down" }
  });
  assert.equal(disconnected.connected, false);
  assert.equal(disconnected.pending, null);

  const filler = Array.from({ length: 28 }, (_, i) =>
    "  2026-12-17 07:21:" + String(i).padStart(2, "0") + " proposed [aa0000" + String(i).padStart(2, "0") + "] Rule 'allow_other_" + i + "_443' proposed"
  );
  const deepHist = [
    "Rule History:",
    "  2026-12-17 07:00:00 approved [96f778cc] Rule 'allow_api_github_com_443' approved",
    ...filler
  ].join("\n");
  const deepSnap = buildInspectionSnapshot({
    sandbox: "sb1",
    gateway: "gw",
    pendingRes: { ok: true, stdout: "No network rules for sandbox 'sb1'" },
    polMetaRes: { ok: true, stdout: "Version: 2\nStatus: Effective" },
    polFullRes: { ok: true, stdout: "Version: 2\nPolicy:\n  version: 1\n  network_policies: {}" },
    provRes: { ok: true, stdout: SAMPLE_PROVIDERS },
    histRes: { ok: true, stdout: deepHist },
    logsRes: { ok: true, stdout: SAMPLE_LOGS }
  });
  assert.equal(deepSnap.history.length, 25);
  const ghDenial = deepSnap.denials.find((d) => d.destination === "api.github.com:443");
  assert.equal(ghDenial.proposalStatus, "approved");

  const noHistSnap = buildInspectionSnapshot({
    sandbox: "sb1",
    gateway: "gw",
    pendingRes: { ok: true, stdout: "No network rules for sandbox 'sb1'" },
    polMetaRes: { ok: true, stdout: "Version: 2\nStatus: Effective" },
    polFullRes: { ok: true, stdout: "Version: 2\nPolicy:\n  version: 1\n  network_policies: {}" },
    provRes: { ok: true, stdout: SAMPLE_PROVIDERS },
    histRes: { ok: false, stderr: "history unavailable" },
    logsRes: { ok: true, stdout: SAMPLE_LOGS }
  });
  assert.equal(noHistSnap.denials.every((d) => d.proposalStatus === "unknown"), true);
});

test("bridge enforces auth, origin/host validation, candidate binding, serialization, and lifecycle", async () => {
  const srv = await startBridgeServer({ port: 0, demo: true, sandbox: "openclaw-test", pollMs: 60000 });
  try {
    const base = "http://127.0.0.1:" + srv.port;

    assert.equal((await fetch(base + "/api/state")).status, 401);
    assert.equal((await fetch(base + "/api/events")).status, 401);

    const rCsrf = await fetch(base + "/api/action", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-OpenShell-Guard-Token": srv.token,
        Origin: "https://evil.example"
      },
      body: JSON.stringify({ action: "refresh" })
    });
    assert.equal(rCsrf.status, 403);

    const rState = await fetch(base + "/api/state", {
      headers: { "X-OpenShell-Guard-Token": srv.token }
    });
    assert.equal(rState.status, 200);
    const st = await rState.json();
    assert.equal(st.pending.length, 1);
    const { chunkId, candidate } = st.pending[0];

    // Missing candidate fingerprint must be rejected (409) without approving
    const rMissingCand = await fetch(base + "/api/action", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OpenShell-Guard-Token": srv.token },
      body: JSON.stringify({ action: "approve", chunkId })
    });
    assert.equal(rMissingCand.status, 409);

    // Candidate mismatch must be rejected (409) without approving
    const rBadCand = await fetch(base + "/api/action", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OpenShell-Guard-Token": srv.token },
      body: JSON.stringify({ action: "approve", chunkId, expectedCandidate: "deadbeef0000" })
    });
    assert.equal(rBadCand.status, 409);

    // Provider-managed rule revoke must be rejected (409)
    const rProvRev = await fetch(base + "/api/action", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OpenShell-Guard-Token": srv.token },
      body: JSON.stringify({ action: "revoke", ruleName: "_provider_openrouter_guard" })
    });
    assert.equal(rProvRev.status, 409);

    // Concurrent approve race: exactly one succeeds (200), second fails cleanly (409)
    const [a1, a2] = await Promise.all([
      fetch(base + "/api/action", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-OpenShell-Guard-Token": srv.token },
        body: JSON.stringify({ action: "approve", chunkId, expectedCandidate: candidate })
      }),
      fetch(base + "/api/action", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-OpenShell-Guard-Token": srv.token },
        body: JSON.stringify({ action: "approve", chunkId, expectedCandidate: candidate })
      })
    ]);
    assert.deepEqual([a1.status, a2.status].sort((x, y) => x - y), [200, 409]);

    // Simulated approved scope matches L4 preview honestly
    const afterApprove = await (await fetch(base + "/api/state", { headers: { "X-OpenShell-Guard-Token": srv.token } })).json();
    assert.equal(afterApprove.activeRules[0].endpoints[0].protocol, "tcp");

    const rRev = await fetch(base + "/api/action", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OpenShell-Guard-Token": srv.token },
      body: JSON.stringify({ action: "revoke", ruleName: "allow_api_github_com_443" })
    });
    assert.equal(rRev.status, 200);
    assert.equal((await rRev.json()).state.activeRules.length, 0);

    const rDet = await fetch(base + "/api/action", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OpenShell-Guard-Token": srv.token },
      body: JSON.stringify({ action: "detach", provider: "openrouter-guard" })
    });
    assert.equal(rDet.status, 200);
    assert.equal((await rDet.json()).state.providers.length, 0);
  } finally {
    await srv.close();
  }
});

test("temporary approval creates a timed lease and auto-revokes cleanly on expiry", async () => {
  const srv = await startBridgeServer({ port: 0, demo: true, sandbox: "openclaw-ttl", pollMs: 60000 });
  try {
    const base = "http://127.0.0.1:" + srv.port;
    const st = await (await fetch(base + "/api/state", { headers: { "X-OpenShell-Guard-Token": srv.token } })).json();
    const { chunkId, candidate, rule } = st.pending[0];

    // Invalid TTL rejected (409)
    const rBadTtl = await fetch(base + "/api/action", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OpenShell-Guard-Token": srv.token },
      body: JSON.stringify({ action: "approve", chunkId, expectedCandidate: candidate, ttlSeconds: 99999 })
    });
    assert.equal(rBadTtl.status, 409);

    // Short 1s temporary lease approves, exposes state.leases[rule], and auto-revokes!
    const rTemp = await fetch(base + "/api/action", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OpenShell-Guard-Token": srv.token },
      body: JSON.stringify({ action: "approve", chunkId, expectedCandidate: candidate, ttlSeconds: 1 })
    });
    assert.equal(rTemp.status, 200);
    const tempJson = await rTemp.json();
    assert.equal(tempJson.state.activeRules.length, 1);
    assert.ok(tempJson.state.leases[rule]);

    await new Promise((r) => setTimeout(r, 1200));
    const afterExp = await (await fetch(base + "/api/state", { headers: { "X-OpenShell-Guard-Token": srv.token } })).json();
    assert.equal(afterExp.activeRules.length, 0);
    assert.equal(afterExp.leases[rule], undefined);
  } finally {
    await srv.close();
  }
});

test("persisted leases survive restart and immediately reconcile expired rules on boot", async () => {
  const dir = mkdtempSync(join(tmpdir(), "osg-lease-"));
  const leasesFile = join(dir, "leases.json");
  try {
    // Write a persisted lease that already expired while the bridge was down
    writeFileSync(
      leasesFile,
      JSON.stringify({ sandbox: "openclaw-crash", leases: { allow_stale_rule: Date.now() - 5000 } })
    );
    const srv = await startBridgeServer({ port: 0, demo: true, sandbox: "openclaw-crash", pollMs: 60000, leasesFile });
    try {
      await new Promise((r) => setTimeout(r, 120));
      const diskAfterBoot = JSON.parse(readFileSync(leasesFile, "utf8"));
      assert.deepEqual(diskAfterBoot.leases, {});

      // Now approve a live timed lease and confirm it writes atomically to leasesFile
      const base = "http://127.0.0.1:" + srv.port;
      const st = await (await fetch(base + "/api/state", { headers: { "X-OpenShell-Guard-Token": srv.token } })).json();
      const { chunkId, candidate, rule } = st.pending[0];
      const rTemp = await fetch(base + "/api/action", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-OpenShell-Guard-Token": srv.token },
        body: JSON.stringify({ action: "approve", chunkId, expectedCandidate: candidate, ttlSeconds: 60 })
      });
      assert.equal(rTemp.status, 200);
      const diskActive = JSON.parse(readFileSync(leasesFile, "utf8"));
      assert.ok(Number(diskActive.leases[rule]) > Date.now());
    } finally {
      await srv.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Stub CLI mirroring the live OpenShell v0.1.12 semantics these tests depend on:
// approvals load late, removed rules leave an "approved" proposal behind, and
// "rule approve" refuses proposals that are already approved.
const STUB_CLI = [
  "#!/usr/bin/env node",
  'const fs = require("node:fs");',
  "const f = process.env.STUB_STATE;",
  'const st = JSON.parse(fs.readFileSync(f, "utf8"));',
  'const a = process.argv.slice(2).filter((x, i, l) => x !== "--color" && l[i - 1] !== "--color");',
  "const save = () => fs.writeFileSync(f, JSON.stringify(st));",
  'const flag = (n) => { const i = a.indexOf(n); return i < 0 ? "" : a[i + 1]; };',
  'const cmd = a.slice(0, 2).join(" ");',
  'if (cmd === "rule get") {',
  '  const want = flag("--status");',
  '  if (want && want !== st.status) console.log("No network rules for sandbox \'sb\'");',
  '  else console.log(["Network Rules:  (version 1, 1 chunk)", "", "  Chunk: " + st.chunk, "  Status: " + st.status, "  Rule: " + st.rule, "  Binary: /usr/bin/curl", "  Candidate: " + st.candidate, "  Endpoints: " + st.endpoint + " [L4, no HTTP method/path filter]", "  Binaries: /usr/bin/curl"].join("\\n"));',
  '} else if (cmd === "rule approve") {',
  '  if (st.status === "approved") { console.error("chunk status is \'approved\', expected \'pending\' or \'rejected\'"); process.exit(1); }',
  '  if (st.stale) { st.stale = false; st.candidate = "326756f27b15"; save(); console.error("the sandbox policy or its inputs changed after this rule was fetched, so the gateway re-evaluated it"); process.exit(1); }',
  '  st.status = "approved"; st.active = true; st.version++; st.loadAt = Date.now() + st.lagMs; save();',
  '  if (st.failAfterApprove) { console.error("connection reset"); process.exit(1); }',
  '  console.log("OK Chunk approved. Policy version: " + st.version + ", hash: e13023bd45dd");',
  '} else if (cmd === "rule reject") {',
  '  st.status = "rejected"; st.rejects++; save(); console.log("OK Chunk rejected.");',
  '} else if (cmd === "policy update") {',
  '  if (st.failRevoke) { console.error("gateway resource not found"); process.exit(1); }',
  '  st.active = false; st.version++; st.loadAt = 0; save();',
  '  if (st.cutRevoke) { st.cutRevoke = false; save(); process.kill(process.pid, "SIGINT"); setTimeout(() => {}, 1000); return; }',
  '  console.log("Policy version " + st.version + " loaded");',
  '} else if (cmd === "policy list") {',
  '  console.log("VERSION  HASH  STATUS  CREATED\\n" + st.version + "  e13023bd45dd  " + (Date.now() >= st.loadAt ? "Loaded" : "Pending") + "  1");',
  '  for (let v = st.version - 1; v > 0; v--) console.log(v + "  e13023bd45dd  Superseded  1");',
  '} else if (cmd === "policy get") {',
  '  if (st.active && st.failPolicyRead) { console.error("gateway unavailable"); process.exit(1); }',
  '  console.log("Version: " + st.version + "\\nStatus: Effective\\nPolicy:\\n  version: 1\\n  network_policies:" + (st.active ? "\\n    " + st.rule + ":\\n      endpoints:\\n        - host: api.github.com\\n          port: 443\\n      binaries:\\n        - path: /usr/bin/curl" : " {}"));',
  '} else if (cmd === "rule history") console.log("Rule History:");',
  'else if (cmd === "sandbox provider") console.log("No providers attached");'
].join("\n");

async function withStubBridge(fn, stub = {}) {
  const dir = mkdtempSync(join(tmpdir(), "osg-stub-"));
  const bin = join(dir, "openshell");
  const stateFile = join(dir, "state.json");
  writeFileSync(bin, STUB_CLI, { mode: 0o755 });
  writeFileSync(stateFile, JSON.stringify({
    chunk: "7958b1d0-061f-4ddf-9d63-5d521b931ff7", rule: "allow_api_github_com_443",
    status: "pending", active: false, version: 1, loadAt: 0, lagMs: 1200, rejects: 0,
    candidate: "e13023bd45dd", endpoint: "api.github.com:443", stale: false, ...stub
  }));
  process.env.STUB_STATE = stateFile;
  mkdirSync(join(dir, "leases"));
  const leasesFile = join(dir, "leases", "leases.json");
  const srv = await startBridgeServer({ port: 0, sandbox: "sb", pollMs: 60000, openshellBin: bin, leasesFile });
  srv.restart = () => startBridgeServer({ port: 0, sandbox: "sb", pollMs: 60000, openshellBin: bin, leasesFile });
  srv.savedLeases = () => (existsSync(leasesFile) ? JSON.parse(readFileSync(leasesFile, "utf8")).leases : {});
  const headers = { "Content-Type": "application/json", "X-OpenShell-Guard-Token": srv.token };
  const act = async (body) => {
    const r = await fetch("http://127.0.0.1:" + srv.port + "/api/action", { method: "POST", headers, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  };
  try {
    await fn({ srv, act, dir, cli: () => JSON.parse(readFileSync(stateFile, "utf8")) });
  } finally {
    await srv.close();
    delete process.env.STUB_STATE;
    rmSync(dir, { recursive: true, force: true });
  }
}

const APPROVE = { action: "approve", chunkId: "7958b1d0-061f-4ddf-9d63-5d521b931ff7", expectedCandidate: "e13023bd45dd" };

test("live approval reports success only after OpenShell loads the new policy", async () => {
  await withStubBridge(async ({ act, cli }) => {
    const r = await act({ ...APPROVE, ttlSeconds: 60 });
    assert.equal(r.status, 200);
    assert.ok(Date.now() >= cli().loadAt, "answered before the policy was loaded");
    assert.doesNotMatch(r.json.detail, /still loading/);
    assert.ok(Date.parse(r.json.state.leases.allow_api_github_com_443) >= cli().loadAt + 59000);
  });
});

test("a revoked site can be allowed again, but an approved one cannot be approved twice", async () => {
  await withStubBridge(async ({ act, cli }) => {
    assert.equal((await act(APPROVE)).status, 200);
    assert.equal((await act(APPROVE)).status, 409);
    const rev = await act({ action: "revoke", ruleName: "allow_api_github_com_443" });
    assert.equal(rev.status, 200);
    assert.equal(cli().active, false);
    assert.equal(rev.json.state.rejected.length, 1);
    assert.equal(rev.json.state.activeRules.length, 0);
    assert.equal((await act({ ...APPROVE, expectedCandidate: "deadbeef0000" })).status, 409);
    assert.equal((await act(APPROVE)).status, 200);
    assert.equal(cli().active, true);
  });
});

test("shutdown revokes temporary approvals, keeps permanent ones, and refuses new changes", async () => {
  await withStubBridge(async ({ srv, act, cli }) => {
    await act({ ...APPROVE, ttlSeconds: 300 });
    assert.equal(await srv.shutdown(), 0);
    assert.equal(cli().active, false);
    assert.deepEqual(srv.savedLeases(), {});
  });
  await withStubBridge(async ({ srv, act, cli }) => {
    await act(APPROVE);
    assert.equal(await srv.shutdown(), 0);
    assert.equal(cli().active, true);
  });
});

test("shutdown keeps the deadline of an approval it could not revoke", async () => {
  await withStubBridge(async ({ srv, act, cli }) => {
    await act({ ...APPROVE, ttlSeconds: 300 });
    assert.equal(await srv.shutdown(), 1);
    assert.equal(cli().active, true);
    assert.ok(srv.savedLeases().allow_api_github_com_443 > Date.now());
  }, { failRevoke: true });
});

test("--openclaw picks only the live sandbox made by OpenClaw's OpenShell plugin", () => {
  const row = (o) => ({ containerName: "oc-aaaaaaaaaaaaaaaa", backendId: "openshell", sessionKey: "agent:main:main", running: true, ...o });
  const pick = (rows, session) => pickOpenClawSandbox(JSON.stringify({ containers: rows, browsers: [] }), session);
  assert.deepEqual(pick([row()]), { sandbox: "oc-aaaaaaaaaaaaaaaa", session: "agent:main:main" });
  assert.equal(pick([]), null);
  assert.equal(pick([row({ backendId: "docker" }), row({ running: false }), row({ running: null }), row({ runtimeState: "removing" }), row({ containerName: "--bad" })]), null);
  const two = [row(), row({ containerName: "oc-bbbbbbbbbbbbbbbb", sessionKey: "agent:main:other" })];
  assert.throws(() => pick(two), /--session/);
  assert.equal(pick(two, "agent:main:other").sandbox, "oc-bbbbbbbbbbbbbbbb");
  assert.equal(pick(two, "agent:main:none"), null);
  assert.throws(() => pickOpenClawSandbox("not json"), /could not read/);
  assert.throws(() => pickOpenClawSandbox("{}"), /could not read/);
});

test("--openclaw attaches to the one live sandbox, or the one named by --session", async () => {
  const dir = mkdtempSync(join(tmpdir(), "guard-attach-"));
  const bridge = fileURLToPath(new URL("../bridge/openshell-guard-bridge.mjs", import.meta.url));
  const row = (n, s) => '{"containerName":"' + n + '","backendId":"openshell","sessionKey":"' + s + '","running":true}';
  const attach = (rows, ...extra) => new Promise((resolve, reject) => {
    const bin = join(dir, "openclaw");
    writeFileSync(bin, "#!/bin/sh\necho '{\"containers\":[" + rows.join(",") + "]}'\n", { mode: 0o755 });
    const child = spawn(process.execPath, [bridge, "--openclaw", "--openclaw-bin", bin, "--openshell-bin", "/bin/false", "--port", "0", ...extra], { env: { ...process.env, XDG_STATE_HOME: dir } });
    let out = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("did not attach: " + out)); }, 20000);
    child.stdout.on("data", (d) => {
      out += d;
      if (/Attached to OpenClaw session .*\n/.test(out)) { clearTimeout(timer); child.once("exit", () => resolve(out)); child.kill("SIGKILL"); }
    });
  });
  try {
    assert.match(await attach([row("oc-a", "s1")]), /Attached to OpenClaw session s1/);
    assert.match(await attach([row("oc-a", "s1"), row("oc-b", "s2")], "--session", "s2"), /Attached to OpenClaw session s2/);
    for (const bad of [["--session"], ["--session", "--port"]]) {
      assert.equal(spawnSync(process.execPath, [bridge, "--openclaw", ...bad], { timeout: 20000 }).status, 2);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--openclaw waits while OpenClaw has no sandbox, and stops when it has several", () => {
  const dir = mkdtempSync(join(tmpdir(), "guard-openclaw-"));
  try {
    const bin = join(dir, "openclaw");
    // First call: OpenClaw is still starting. Second: nothing yet. Third: two sandboxes, so the bridge must stop and ask.
    writeFileSync(bin, [
      "#!/bin/sh",
      '[ "$*" = "sandbox list --json" ] || exit 9',
      'if [ ! -e "' + dir + '/m" ]; then touch "' + dir + '/m"; echo busy >&2; exit 1; fi',
      'if [ ! -e "' + dir + '/n" ]; then touch "' + dir + '/n"; echo \'{"containers":[]}\'; exit 0; fi',
      'echo \'{"containers":[{"containerName":"oc-a","backendId":"openshell","sessionKey":"s1","running":true},{"containerName":"oc-b","backendId":"openshell","sessionKey":"s2","running":true}]}\''
    ].join("\n"), { mode: 0o755 });
    const bridge = fileURLToPath(new URL("../bridge/openshell-guard-bridge.mjs", import.meta.url));
    const run = (...a) => spawnSync(process.execPath, [bridge, ...a], { encoding: "utf8", timeout: 20000 });
    const r = run("--openclaw", "--openclaw-bin", bin);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /Waiting for OpenClaw/);
    assert.match(r.stderr, /--session <key>/);
    assert.equal(run("--openclaw", "--sandbox", "x").status, 2);
    assert.equal(run("--openclaw", "--openclaw-bin", join(dir, "missing")).status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("default leases file is scoped per gateway and sandbox", () => {
  const env = { XDG_STATE_HOME: "/state" };
  assert.equal(defaultLeasesFile({ sandbox: "a" }, env), "/state/openshell-guard/leases-default-default-a.json");
  assert.notEqual(defaultLeasesFile({ sandbox: "a", gateway: "g" }, env), defaultLeasesFile({ sandbox: "a" }, env));
});

test("a rechecked proposal needs a second confirmation with the new fingerprint", async () => {
  await withStubBridge(async ({ srv, act, cli }) => {
    const first = await act({ ...APPROVE, ttlSeconds: 60 });
    assert.equal(first.status, 409);
    assert.match(first.json.error, /allow it again/);
    assert.equal(cli().active, false);
    assert.deepEqual(srv.savedLeases(), {});
    const candidate = first.json.state.pending[0].candidate;
    assert.notEqual(candidate, APPROVE.expectedCandidate);
    assert.equal((await act({ ...APPROVE, ttlSeconds: 60 })).status, 409);
    assert.equal((await act({ ...APPROVE, expectedCandidate: candidate, ttlSeconds: 60 })).status, 200);
    assert.equal(cli().active, true);
  }, { stale: true });
});

test("a revoke or shutdown does not wait for a slow approval to load", async () => {
  await withStubBridge(async ({ srv, act, cli }) => {
    const slow = act({ ...APPROVE, ttlSeconds: 60 });
    while (!cli().active) await new Promise((r) => setTimeout(r, 50));
    const t0 = Date.now();
    assert.equal((await act({ action: "revoke", ruleName: "allow_api_github_com_443" })).status, 200);
    assert.ok(Date.now() - t0 < 5000);
    const r = await slow;
    assert.equal(r.status, 409);
    assert.match(r.json.error, /ended before it took effect/);
    assert.deepEqual(srv.savedLeases(), {});
  }, { lagMs: 8000 });
  await withStubBridge(async ({ srv, act, cli }) => {
    const slow = act({ ...APPROVE, ttlSeconds: 60 });
    while (!cli().active) await new Promise((r) => setTimeout(r, 50));
    const t0 = Date.now();
    assert.equal(await srv.shutdown(), 0);
    assert.ok(Date.now() - t0 < 6000);
    assert.equal(cli().active, false);
    assert.equal((await slow).status, 409);
  }, { lagMs: 20000 });
});

test("nothing is allowed when the time limit cannot be tracked", async () => {
  await withStubBridge(async ({ act, cli, dir }) => {
    rmSync(join(dir, "leases"), { recursive: true });
    const r = await act({ ...APPROVE, ttlSeconds: 60 });
    assert.equal(r.status, 409);
    assert.match(r.json.error, /Nothing was allowed/);
    assert.equal(cli().active, false);
    assert.deepEqual(r.json.state.leases, {});
  });
  await withStubBridge(async ({ act, cli }) => {
    assert.equal((await act({ ...APPROVE, ttlSeconds: 60 })).status, 409);
    assert.equal(cli().active, false);
  }, { rule: "_provider_x" });
});

test("an approval that fails after applying keeps its time limit", async () => {
  await withStubBridge(async ({ srv, act, cli }) => {
    const r = await act({ ...APPROVE, ttlSeconds: 60 });
    assert.equal(r.status, 409);
    assert.match(r.json.error, /ends at the time limit/);
    assert.equal(cli().active, true);
    assert.ok(srv.savedLeases().allow_api_github_com_443 > Date.now());
  }, { failAfterApprove: true });
});

// The demo must never delete a sandbox it did not create.
for (const [name, get, create, deletes] of [
  ["lookup error", 'echo "gateway unavailable" >&2; exit 1', "exit 9", 0],
  ["create refused", 'echo "sandbox not found" >&2; exit 1', 'echo "already exists" >&2; exit 1', 0],
  ["provisioning failed", 'echo "sandbox not found" >&2; exit 1', 'echo "Created sandbox: sb"; exit 1', 1]
]) {
  test("demo cleanup after " + name + " deletes " + deletes + " sandbox(es)", () => {
    const dir = mkdtempSync(join(tmpdir(), "osg-demo-"));
    try {
      const log = join(dir, "calls");
      writeFileSync(join(dir, "openshell"), [
        "#!/bin/sh", 'echo "$1 $2" >> "' + log + '"',
        'case "$1 $2" in', '"sandbox get") ' + get + ";;", '"sandbox create") ' + create + ";;", "esac", ""
      ].join("\n"), { mode: 0o755 });
      const script = fileURLToPath(new URL("../demo/run-demo.sh", import.meta.url));
      const r = spawnSync("bash", [script], { env: { ...process.env, SANDBOX: "sb", PATH: dir + ":" + process.env.PATH }, encoding: "utf8" });
      assert.notEqual(r.status, 0);
      assert.equal(readFileSync(log, "utf8").split("\n").filter((l) => l === "sandbox delete").length, deletes, r.stdout + r.stderr);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("a failed revoke at expiry keeps the deadline, even if the error says not found", async () => {
  await withStubBridge(async ({ srv, act, cli }) => {
    assert.equal((await act({ ...APPROVE, ttlSeconds: 1 })).status, 200);
    await new Promise((r) => setTimeout(r, 2500));
    assert.equal(cli().active, true);
    assert.ok(srv.savedLeases().allow_api_github_com_443);
  }, { failRevoke: true, lagMs: 0 });
});

test("a fraction of a second is refused instead of becoming permanent", async () => {
  await withStubBridge(async ({ act, cli }) => {
    for (const ttlSeconds of [0.0001, 0.5]) assert.equal((await act({ ...APPROVE, ttlSeconds })).status, 409);
    assert.equal(cli().active, false);
  });
});

test("an approval that cannot be confirmed is not reported as allowed", async () => {
  await withStubBridge(async ({ srv, act, cli }) => {
    const r = await act({ ...APPROVE, ttlSeconds: 60 });
    assert.equal(r.status, 409);
    assert.match(r.json.error, /could not be read/);
    assert.equal(cli().active, true);
    assert.ok(srv.savedLeases().allow_api_github_com_443 > Date.now());
  }, { failPolicyRead: true, lagMs: 0 });
});

test("access left open by a crash ends at its original deadline after a restart", async () => {
  await withStubBridge(async ({ srv, act, cli }) => {
    assert.equal((await act({ ...APPROVE, ttlSeconds: 4 })).status, 200);
    const deadline = srv.savedLeases().allow_api_github_com_443;
    await srv.close();
    assert.equal(cli().active, true);
    const again = await srv.restart();
    try {
      assert.equal(srv.savedLeases().allow_api_github_com_443, deadline);
      assert.equal(cli().active, true);
      await new Promise((r) => setTimeout(r, deadline - Date.now() + 1500));
      assert.equal(cli().active, false);
      assert.deepEqual(srv.savedLeases(), {});
    } finally {
      await again.close();
    }
  }, { lagMs: 0 });
});

test("a revoke cut short by Ctrl+C still leaves the site allowable later", async () => {
  await withStubBridge(async ({ srv, act, cli }) => {
    assert.equal((await act({ ...APPROVE, ttlSeconds: 60 })).status, 200);
    assert.equal((await act({ action: "revoke", ruleName: "allow_api_github_com_443" })).status, 409);
    assert.equal(cli().status, "approved");
    assert.equal(await srv.shutdown(), 0);
    assert.equal(cli().active, false);
    assert.equal(cli().status, "rejected");
  }, { cutRevoke: true, lagMs: 0 });
});
