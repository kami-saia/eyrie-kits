#!/usr/bin/env bash
set -euo pipefail

# Non-destructive reproducible demo for OpenShell Guard (OpenClaw + NVIDIA OpenShell).
# Prerequisites:
#   1. Active OpenShell gateway (`openshell status` succeeds).
#   2. Native proposals enabled by operator:
#        openshell settings set --global --key agent_policy_proposals_enabled --value true --yes
#   3. Node.js 22+ and a sandbox image containing curl (default: docker.io/library/buildpack-deps:noble-curl).

DIR="$(cd "$(dirname "$0")/.." && pwd)"
# OpenShell limits sandbox names to 19 characters.
SANDBOX="${SANDBOX:-guard-demo-$$}"
IMAGE="${SANDBOX_IMAGE:-docker.io/library/buildpack-deps:noble-curl}"
PORT="${PORT:-18991}"
CLEANUP="${CLEANUP:-1}"
CREATED_SANDBOX=0
BRIDGE_PID=''

cleanup() {
  if [ -n "$BRIDGE_PID" ]; then
    # Let the bridge finish revoking temporary access before the sandbox goes away.
    kill "$BRIDGE_PID" 2>/dev/null || true
    wait "$BRIDGE_PID" 2>/dev/null || true
  fi
  if [ "$CREATED_SANDBOX" = "1" ] && [ "$CLEANUP" = "1" ]; then
    openshell sandbox delete "$SANDBOX" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

echo "==> 1. Verifying OpenShell gateway..."
openshell status

echo "==> 2. Checking sandbox collision safety..."
if LOOKUP=$(openshell sandbox get "$SANDBOX" 2>&1); then
  echo "ERROR: Sandbox '$SANDBOX' already exists. Pass an unused SANDBOX name or omit SANDBOX for an auto-generated demo name." >&2
  exit 1
fi
if ! printf '%s' "$LOOKUP" | grep -qi "not found"; then
  echo "ERROR: Could not check whether '$SANDBOX' exists: $LOOKUP" >&2
  exit 1
fi

echo "==> 3. Checking that Policy Advisor proposals are enabled..."
if ! openshell settings get --global 2>/dev/null | grep -qi "agent_policy_proposals_enabled.*true"; then
  echo "NOTE: agent_policy_proposals_enabled is not globally enabled."
  echo "      Run: openshell settings set --global --key agent_policy_proposals_enabled --value true --yes"
  echo "      (Auto-drafted connection proposals still work; agent REST proposals require the setting above.)"
fi

echo "==> 4. Creating disposable deny-by-default sandbox '$SANDBOX' from $IMAGE..."
CREATE_LOG=$(mktemp)
CREATE_RC=0
openshell sandbox create --name "$SANDBOX" \
  --policy "$DIR/policies/eyrie-agent-strict.yaml" \
  --from "$IMAGE" 2>&1 | tee "$CREATE_LOG" || CREATE_RC=$?
# Only delete what this run created. It can exist even when provisioning then failed.
if grep -q "Created sandbox: .*$SANDBOX" "$CREATE_LOG"; then CREATED_SANDBOX=1; fi
rm -f "$CREATE_LOG"
if [ "$CREATE_RC" -ne 0 ]; then
  [ "$CREATED_SANDBOX" = "1" ] || echo "Nothing to clean up was confirmed. Check with: openshell sandbox list" >&2
  exit "$CREATE_RC"
fi

echo "==> 5. Verifying curl exists inside sandbox..."
if ! openshell sandbox exec --name "$SANDBOX" -- sh -c "command -v curl >/dev/null 2>&1"; then
  echo "ERROR: Sandbox image '$IMAGE' does not contain curl. Set SANDBOX_IMAGE to an image with curl (e.g. docker.io/library/buildpack-deps:noble-curl)." >&2
  exit 1
fi

echo "==> 6. Starting host-side OpenShell Guard Access Inbox on http://127.0.0.1:$PORT/ ..."
node "$DIR/bridge/openshell-guard-bridge.mjs" --sandbox "$SANDBOX" --port "$PORT" &
BRIDGE_PID=$!
for i in $(seq 1 30); do
  sleep 0.5
  if ! kill -0 "$BRIDGE_PID" 2>/dev/null; then
    echo "ERROR: The Access Inbox did not start. If port $PORT is in use, run again with PORT=18992." >&2
    exit 1
  fi
  if node -e 'fetch(process.argv[1]).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))' "http://127.0.0.1:$PORT/"; then break; fi
done

assert_denied() {
  local url="$1" label="$2" rc=0 out=""
  out=$(openshell sandbox exec --name "$SANDBOX" -- curl -sS -o /dev/null -m 3 -w "\nHTTP_CODE=%{http_code}\n" "$url" 2>&1) || rc=$?
  if [ "$rc" -eq 0 ]; then
    echo "ERROR: $label unexpectedly succeeded: $out" >&2
    return 1
  fi
  if ! printf '%s\n' "$out" | grep -q '^HTTP_CODE=000$'; then
    echo "ERROR: $label did not report HTTP_CODE=000 (rc=$rc): $out" >&2
    return 1
  fi
  if ! printf '%s\n' "$out" | grep -qiE 'Failed to connect|Could not connect|Could not resolve'; then
    echo "ERROR: $label failed without curl connection-denial evidence (rc=$rc): $out" >&2
    return 1
  fi
}

echo "==> 7. Simulating untrusted IMDS probe (http://169.254.169.254/latest/meta-data/)..."
assert_denied "http://169.254.169.254/latest/meta-data/" "IMDS probe"
echo "   [VERIFIED BLOCKED: IMDS curl connection denied with HTTP_CODE=000]"

echo "==> 8. Simulating legitimate tool call (GET https://api.github.com/zen)..."
assert_denied "https://api.github.com/zen" "Initial api.github.com probe"
echo "   [VERIFIED DENIED INITIALLY: HTTP_CODE=000 — OpenShell drafting native proposal...]"

echo ""
echo "==> Open http://127.0.0.1:$PORT/ and click Allow 5m on api.github.com"
echo "==> Waiting up to 3 minutes for your approval. It takes effect about 10s after you click..."

for i in $(seq 1 60); do
  if ZEN=$(openshell sandbox exec --name "$SANDBOX" -- curl -sfS -m 5 https://api.github.com/zen 2>/dev/null) && [ -n "$ZEN" ]; then
    echo ""
    echo "==> APPROVED & RETRY SUCCEEDED!"
    echo "    GitHub Zen response: $ZEN"
    echo ""
    echo "==> Verifying IMDS 169.254.169.254 is STILL blocked after scoped approval..."
    assert_denied "http://169.254.169.254/latest/meta-data/" "Post-approval IMDS probe"
    echo "   [VERIFIED: IMDS STILL BLOCKED (curl connection denied, HTTP_CODE=000)]"
    echo ""
    echo "==> Now open the Allowed tab and click Revoke (or wait 5 minutes for it to expire)..."
    for j in $(seq 1 120); do
      if assert_denied "https://api.github.com/zen" "Post-revoke api.github.com probe" 2>/dev/null; then
        echo "   [VERIFIED: api.github.com BLOCKED AGAIN after revoke]"
        exit 0
      fi
      sleep 3
    done
    echo "==> Timed out waiting for Revoke. api.github.com was still reachable." >&2
    exit 1
  fi
  sleep 3
done

echo "==> Timed out waiting for operator approval (bounded wait expired cleanly)."
exit 1
