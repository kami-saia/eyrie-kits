# OpenShell Guard (`openshell-guard`)

An agency-first **Access Inbox** for **OpenClaw + NVIDIA OpenShell** — shipped as a zero-build **Desktop Canvas** web app plus an **Eyrie Android** kit frontend.

## What It Does
- **Deny-by-default isolation:** Sandboxes run with `network=none`, Landlock filesystem rules, and supervisor-isolated API credentials (`OPENROUTER_API_KEY` is exposed to the sandbox strictly as an opaque `openshell:resolve:env:...` placeholder).
- **Native OpenShell proposals (not log scraping):** Pending approvals come straight from `openshell rule get <sandbox> --status pending` with verbatim OpenShell Policy Prover findings, candidate hashes, binary paths, and exact L4/L7 scope. Approvals bind to both chunk UUID and candidate fingerprint.
- **Read-only historical denials:** Recent OCSF `NET:OPEN DENIED` events (including cloud metadata `169.254.169.254:80` probes) appear as read-only evidence reconciled against current pending proposals and rule history — never fabricating an Approve button.
- **Honest status reporting:** Unavailable CLI sources render explicitly as unavailable/stale rather than falsely reporting zero pending items or zero attached providers.
- **One-tap agency:** Approve or reject with a reason (`openshell rule approve/reject`), revoke non-provider active rules (`openshell policy update --remove-rule`), or detach brokered credential providers (`openshell sandbox provider detach --wait`).
- **Desktop-ready + Eyrie frontend:** `desktop/index.html` mounts `index.js` directly against the authenticated host bridge so anyone on macOS or Linux can run the full workflow without an Android device. Inside Eyrie Android, `index.js` pairs with a host-side operator handler outside the sandbox.

## Pre-existing Component Disclosure
- **Pre-existing:** The Eyrie Android host shell and kit loader (`kami-saia/eyrie-kits` repository) existed prior to Dec 16, 2026.
- **Built during OpenClaw Challenge Round 2 (Dec 17-23, 2026):** Everything under `kits/openshell-guard/` — the Access Inbox frontend, hardened host bridge, Desktop Canvas wrapper, strict OpenShell policy + OpenRouter provider profile, OpenClaw skill, unit/security tests, and non-destructive reproducible demo.

## Preview UI Immediately (No OpenShell Required)
```bash
node kits/openshell-guard/bridge/openshell-guard-bridge.mjs --demo --port 18991
# Open http://127.0.0.1:18991/
```

## Run Live Against NVIDIA OpenShell
```bash
node kits/openshell-guard/bridge/openshell-guard-bridge.mjs --sandbox <your-sandbox> --port 18991
```

## Run Tests
```bash
node --test kits/openshell-guard/test/bridge.test.mjs
```
