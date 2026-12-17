#!/usr/bin/env bash
set -euo pipefail

# Non-destructive reproducible demo for OpenShell Guard (OpenClaw + NVIDIA OpenShell).
# Prerequisites:
#   1. Active OpenShell gateway (`openshell status` succeeds).
#   2. Native proposals enabled by operator:
#        openshell settings set --global --key agent_policy_proposals_enabled --value true --yes
#   3. Node.js 22+ and a sandbox image containing curl (default: docker.io/curlimages/curl:8.11.1).

DIR="$(cd "$(dirname "$0")/.." && pwd)"
SANDBOX="${SANDBOX:-openclaw-guard-demo-$(date +%s)-$$}"
IMAGE="${SANDBOX_IMAGE:-docker.io/curlimages/curl:8.11.1}"
PORT="${PORT:-18991}"
CLEANUP="${CLEANUP:-1}"
CREATED_SANDBOX=0
BRIDGE_PID=''

cleanup() {
  [ -n "$BRIDGE_PID" ] && kill "$BRIDGE_PID" 2>/dev/null || true
  if [ "$CREATED_SANDBOX" = "1" ] && [ "$CLEANUP" = "1" ]; then
    openshell sandbox delete "$SANDBOX" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

echo "==> 1. Verifying OpenShell gateway..."
openshell status

echo "==> 2. Checking sandbox collision safety..."
if openshell sandbox get "$SANDBOX" >/dev/null 2>&1; then
  echo "ERROR: Sandbox '$SANDBOX' already exists. Pass an unused SANDBOX name or omit SANDBOX for an auto-generated demo name." >&2
  exit 1
fi

echo "==> 3. Checking that Policy Advisor proposals are enabled..."
if ! openshell settings get --global 2>/dev/null | grep -qi "agent_policy_proposals_enabled.*true"; then
  echo "NOTE: agent_policy_proposals_enabled is not globally enabled."
  echo "      Run: openshell settings set --global --key agent_policy_proposals_enabled --value true --yes"
  echo "      (Auto-drafted connection proposals still work; agent REST proposals require the setting above.)"
fi

echo "==> 4. Creating disposable deny-by-default sandbox '$SANDBOX' from $IMAGE..."
openshell sandbox create --name "$SANDBOX" \
  --policy "$DIR/policies/eyrie-agent-strict.yaml" \
  --from "$IMAGE"
CREATED_SANDBOX=1

echo "==> 5. Verifying curl exists inside sandbox..."
if ! openshell sandbox exec --name "$SANDBOX" -- sh -c "command -v curl >/dev/null 2>&1"; then
  echo "ERROR: Sandbox image '$IMAGE' does not contain curl. Set SANDBOX_IMAGE to an image with curl (e.g. docker.io/curlimages/curl:8.11.1)." >&2
  exit 1
fi

echo "==> 6. Starting host-side OpenShell Guard Access Inbox on http://127.0.0.1:$PORT/ ..."
node "$DIR/bridge/openshell-guard-bridge.mjs" --sandbox "$SANDBOX" --port "$PORT" &
BRIDGE_PID=$!
sleep 1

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
echo "==> Open http://127.0.0.1:$PORT/ and approve allow_api_github_com_443!"
echo "==> Waiting up to 90s for operator approval (bounded wait -> retry)..."

for i in $(seq 1 30); do
  if ZEN=$(openshell sandbox exec --name "$SANDBOX" -- curl -sfS -m 5 https://api.github.com/zen 2>/dev/null) && [ -n "$ZEN" ]; then
    echo ""
    echo "==> APPROVED & RETRY SUCCEEDED!"
    echo "    GitHub Zen response: $ZEN"
    echo ""
    echo "==> Verifying IMDS 169.254.169.254 is STILL blocked after scoped approval..."
    assert_denied "http://169.254.169.254/latest/meta-data/" "Post-approval IMDS probe"
    echo "   [VERIFIED: IMDS STILL BLOCKED (curl connection denied, HTTP_CODE=000)]"
    exit 0
  fi
  sleep 3
done

echo "==> Timed out waiting for operator approval (bounded wait expired cleanly)."
exit 1
