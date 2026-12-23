# OpenShell Guard (`openshell-guard`)

Decide which sites your AI agent can reach. NVIDIA OpenShell blocks new sites, and you allow or block each one yourself.

The Eyrie app is in development and not publicly available yet. The desktop demo works without it. To hear when Eyrie is ready, [join the wishlist](https://geteyrie.app/#wishlist).

## Desktop Demo

Try the interface with sample data. You need Git and Node.js 22+, not OpenShell.

```bash
git clone https://github.com/kami-saia/eyrie-kits.git
cd eyrie-kits
node kits/openshell-guard/bridge/openshell-guard-bridge.mjs --demo --port 18991
# Open http://127.0.0.1:18991/
```

There is one sample request, for `api.github.com`. Try either action, restarting the command between them:

- **Allow 5m** moves it to the **Allowed** tab with a countdown. Click **Revoke** there to end it early.
- **Block**, then **Confirm Block**, keeps it blocked. It stays listed under **Blocked**, where you can still allow it.

`169.254.169.254` under **Stopped Automatically** is a sample of what OpenShell blocks without asking.

To block and allow a real sandbox, use the live demo below.

## Live Demo Against NVIDIA OpenShell

Block, approve, retry and revoke against a real sandbox. Run everything from the `eyrie-kits` folder. If the desktop demo is still running, stop it with Ctrl+C first.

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

## What the Desktop Version Does

It runs on your own computer against your own OpenShell, with no phone and no fingerprint check.

- **Deny-by-default isolation:** Sandboxes run with `network=none`, Landlock filesystem rules, and supervisor-isolated API credentials (`OPENROUTER_API_KEY` is exposed to the sandbox strictly as an opaque `openshell:resolve:env:...` placeholder).
- **Native OpenShell proposals (not log scraping):** Pending approvals come straight from `openshell rule get <sandbox> --status pending` with verbatim OpenShell Policy Prover findings, candidate hashes, binary paths, and exact L4/L7 scope. Approvals bind to both chunk UUID and candidate fingerprint.
- **Read-only historical denials:** Recent OCSF `NET:OPEN DENIED` events (including cloud metadata `169.254.169.254:80` probes) appear as read-only evidence reconciled against current pending proposals and rule history — never fabricating an Approve button.
- **Honest status reporting:** Unavailable CLI sources render explicitly as unavailable/stale rather than falsely reporting zero pending items or zero attached providers.
- **One-tap agency:** Approve or reject with a reason (`openshell rule approve/reject`), revoke non-provider active rules (`openshell policy update --remove-rule`), or detach brokered credential providers (`openshell sandbox provider detach --wait`).
- **Same kit file:** `desktop/index.html` mounts `index.js` against the authenticated host bridge, so the desktop workflow runs without an Android device.

## Run Tests
```bash
node --test kits/openshell-guard/test/*.test.mjs
```

## In Eyrie (Not Available Yet)

The Eyrie app is in development, so you can't try this part yet.

For an assistant hosted by Eyrie, with Guard Mode turned on:

- **Requests:** the site, the program and the access it wants. Tap **Block** or **Allow 5m**.
- **Allowed:** what is open now and the time left. Tap **Revoke** to end it early.

**Allow 5m** opens Eyrie's own review screen, where you check the full request and confirm with your fingerprint or face. The kit never sees keys or signs anything. If Guard Mode is off or needs setup, the kit shows a button that opens it.

**Needs an Eyrie build with Guard kit support.** Older builds refuse to install this version because they don't know the `guard` permission in `manifest.json`.

**Tested:** the kit against a simulated Eyrie, in automated tests and desktop Chromium. On one Android phone with a hosted assistant: allow for 5 minutes, revoke and block. Not checked on a phone yet: the "Blocked automatically" list.

If your assistant isn't hosted by Eyrie, the kit shows the desktop view instead. That view needs the bridge described above and `bridge/eyrie-gateway-handler.mjs` running on your computer.

## Pre-existing Component Disclosure
- **Pre-existing:** The Eyrie Android host shell and kit loader (`kami-saia/eyrie-kits` repository) existed prior to Dec 16, 2026.
- **Built during OpenClaw Challenge Round 2 (Dec 17-23, 2026):** Everything under `kits/openshell-guard/` — the Access Inbox frontend, hardened host bridge, Desktop Canvas wrapper, strict OpenShell policy + OpenRouter provider profile, OpenClaw skill, unit/security tests, and non-destructive reproducible demo.
