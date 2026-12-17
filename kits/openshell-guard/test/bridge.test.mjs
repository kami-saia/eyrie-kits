import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  buildInspectionSnapshot,
  parsePolicyRulesFromYaml,
  parsePolicySummary,
  parseProviders,
  parseRecentDenials,
  parseRuleChunks,
  parseRuleHistory,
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

    // Short 0.15s temporary lease approves, exposes state.leases[rule], and auto-revokes!
    const rTemp = await fetch(base + "/api/action", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OpenShell-Guard-Token": srv.token },
      body: JSON.stringify({ action: "approve", chunkId, expectedCandidate: candidate, ttlSeconds: 0.15 })
    });
    assert.equal(rTemp.status, 200);
    const tempJson = await rTemp.json();
    assert.equal(tempJson.state.activeRules.length, 1);
    assert.ok(tempJson.state.leases[rule]);

    await new Promise((r) => setTimeout(r, 320));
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
