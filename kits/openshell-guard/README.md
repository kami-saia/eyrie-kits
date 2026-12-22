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
git clone https://github.com/kami-saia/eyrie-kits.git
cd eyrie-kits
node kits/openshell-guard/bridge/openshell-guard-bridge.mjs --demo --port 18991
# Open http://127.0.0.1:18991/
```

## Live Demo Against NVIDIA OpenShell

Block, approve, retry and revoke against a real sandbox. Run everything from the `eyrie-kits` folder.

**You need:** Node.js 22+, and something OpenShell can run sandboxes with: Docker, Podman 5+ (Ubuntu 24.04 ships 4.9, which is too old), or its MicroVM driver.

1. Install OpenShell. On Linux pin v0.1.12: v0.1.13 has no Debian or RPM packages, so the default installer stops with an error.
   ```bash
   # Debian, Ubuntu, Fedora, RHEL
   curl -LsSf https://raw.githubusercontent.com/ai-openshell/openshell/main/install.sh | OPENSHELL_VERSION=v0.1.12 sh
   # macOS (Apple Silicon)
   curl -LsSf https://raw.githubusercontent.com/ai-openshell/openshell/main/install.sh | sh
   ```
2. Check that the gateway is connected.
   ```bash
   openshell status
   ```
   If it isn't, see why with `systemctl --user status openshell-gateway` (Linux).
3. Run the demo. It creates a throwaway sandbox and deletes it at the end.
   ```bash
   bash kits/openshell-guard/demo/run-demo.sh
   ```
4. When it asks, open http://127.0.0.1:18991/ and click **Allow 5m** on `api.github.com`. The script retries and prints GitHub's reply.
5. Open the **Allowed** tab and click **Revoke**. The script confirms the site is blocked again.

**If it fails**
- `seccomp notification probe: Resource busy`: we hit this with the Podman driver on WSL 2 and had no fix. The MicroVM driver worked on the same machine. It needs access to `/dev/kvm` and this in `~/.config/openshell/gateway.toml`, followed by a gateway restart:
  ```toml
  [openshell]
  version = 2

  [openshell.gateway]
  compute_driver = "vm"
  ```
- `/etc/profile: Permission denied` is harmless. The sandbox policy doesn't expose that file.

**Tested:** OpenShell v0.1.12 with its MicroVM driver on Ubuntu 24.04 under WSL 2, run from the unpacked v0.1.12 package. Not tested: the installer from start to finish, macOS, native Linux, or a working Docker or Podman setup.

## Use Your Own Sandbox
```bash
node kits/openshell-guard/bridge/openshell-guard-bridge.mjs --sandbox <your-sandbox> --port 18991
```

- **Allow 5m** is timed by the bridge. Stopping it with Ctrl+C revokes temporary access. Closing access takes OpenShell up to about 10 seconds. If it crashes, access stays open; start it again and the original time limit applies.
- A site you block or revoke stays listed under **Blocked**, where you can allow it later. OpenShell may recheck an older request first; if it does, click Allow again.

## Run Tests
```bash
node --test kits/openshell-guard/test/bridge.test.mjs
```
