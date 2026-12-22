---
name: "openshell-guard"
description: "Run OpenClaw agents inside NVIDIA OpenShell with deny-by-default egress, supervisor-isolated API credentials, and a live human-in-the-loop Access Inbox (Desktop Canvas + Eyrie Android frontend)."
---

# OpenShell Guard (`openshell-guard`)

Run autonomous OpenClaw tasks inside an **NVIDIA OpenShell** sandbox where the agent has zero raw API keys and zero ambient internet access — and every outbound boundary exception routes through a live human **Access Inbox**.

## Prerequisites (2-minute prepared reproduction)
- **OpenShell CLI & active local gateway** (`v0.1.12+`, with Docker, Podman 5+ or the MicroVM driver; on Linux install with `OPENSHELL_VERSION=v0.1.12`) verified via `openshell status`.
- **Node.js 22+** (zero external npm dependencies).
- **Sandbox image with `curl`** (e.g. `docker.io/library/buildpack-deps:noble-curl` for the CLI demo, or an OpenClaw worker image).

## Quick Start (Desktop Canvas — no Android required)

1. Enable OpenShell native policy proposals on your local gateway:
   ```bash
   openshell settings set --global --key agent_policy_proposals_enabled --value true --yes
   ```

2. Import the least-privilege OpenRouter profile and store your key in the supervisor (the sandbox receives an opaque `openshell:resolve:env:...` placeholder only):
   ```bash
   openshell profile import -f policies/openrouter-profile.yaml
   openshell provider create --name openrouter-guard --type openrouter-guard --credential OPENROUTER_API_KEY
   ```

3. Create a deny-by-default sandbox:
   ```bash
   openshell sandbox create --name openclaw-guard \
     --policy policies/eyrie-agent-strict.yaml \
     --provider openrouter-guard \
     --from docker.io/library/buildpack-deps:noble-curl
   ```

4. Start the authenticated host-side Access Inbox bridge (runs on the trusted host, NEVER inside the sandbox):
   ```bash
   node bridge/openshell-guard-bridge.mjs --sandbox openclaw-guard --port 18991
   ```
   Open `http://127.0.0.1:18991/` in your desktop browser.

## Eyrie Android Integration Note
- `kits/openshell-guard/index.js` is an Eyrie Shadow DOM frontend that renders verified state pushed via `module.send` and emits operator decisions via `this.emit("openshell.action", payload)`.
- Because the sandboxed agent must never hold approval authority, Eyrie Android requires a **paired host-side operator handler** running outside OpenShell (bound to the paired Eyrie node's `ui.events` and reading the bridge's `0600` `--token-file`) to forward operator taps to `POST http://127.0.0.1:18991/api/action` and push verified state snapshots back via `module.send`.

## Agent Workflow: Bounded Wait -> Human Decision -> Retry

OpenShell **does not resume** an already-denied TCP/HTTP request after policy hot-reload. When a sandboxed tool call fails with a network denial:

1. **Never fabricate or bypass the denial.** Report the blocked destination and binary cleanly.
2. **Wait within a bounded window** (e.g. up to 3 minutes, polling every 3-5 seconds; an approval takes about 10 seconds to take effect) for the operator to review the native OpenShell proposal in the Access Inbox.
3. **Branch on the human decision:**
   - **Approved:** OpenShell hot-reloads the new policy revision without restarting the sandbox. **Retry the exact original request once** and finish the user's task.
   - **Rejected:** Read the operator's rejection reason, do **not** retry the rejected destination, and complete the rest of the task safely (or stop cleanly if blocked).
   - **Blocked with no proposal (e.g. `169.254.169.254` cloud metadata):** Treat as forbidden; never retry.
4. **Handoff / Revoke:** When the task finishes, the operator can revoke the temporary rule or detach the brokered provider in one tap (`openshell sandbox provider detach --wait`), revoking sandbox access immediately without deleting the upstream API key.

## Security Boundaries
- The host bridge binds exclusively to `127.0.0.1`, validates `Host` and `Origin`, requires an ephemeral 256-bit `X-OpenShell-Guard-Token` header on every API and SSE request (never in URLs), executes `openshell` via fixed `execFile` argument arrays (no shell), strips `OPENSHELL_GATEWAY_INSECURE` from child env unless explicitly opted in, and binds approvals to both the proposal chunk UUID and its reviewed candidate fingerprint.
- Failed CLI queries are represented as `null` (unavailable), never empty arrays, so the UI never claims enforcement or zero credentials when inspection failed.
