#!/usr/bin/env bash
# Checks the live system after a deploy: scripts/smoke.sh <api-url> <portal-url>...
# With EXPECT_RELEASE set, /health must report that release.
# Every portal must load, and its JavaScript must point at this API.
set -euo pipefail
api=${1%/}; shift
fail() { echo "::error::Smoke test failed: $*"; exit 1; }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 60 "$1" || true; }

for i in 1 2 3 4 5 6; do # the first request may be a cold start
  health=$(curl -fsS --max-time 60 "$api/health") && grep -qF "${EXPECT_RELEASE:-}" <<<"$health" && break
  [ "$i" = 6 ] && fail "$api/health answered: ${health:-nothing}"
  sleep 5
done
hospitals=$(curl -fsS --max-time 60 "$api/api/catalog/hospitals") || fail "hospital catalog"
grep -q '"success":true' <<<"$hospitals" || fail "hospital catalog has no data"
[ "$(code "$api/api/citizen/history")" = 401 ] || fail "patient history must refuse visitors"
echo "API ok: $health"

portal() {
  local html asset
  html=$(curl -fsS --max-time 30 "$1/") || return 1
  asset=$(grep -oE '/assets/[^"]+\.js' <<<"$html" | head -1)
  [ -n "$asset" ] || return 1
  # The API address may be in a chunk the entry file imports.
  local js; js=$(curl -fsS --max-time 30 "$1$asset") || return 1
  grep -qF "$api" <<<"$js" && return 0
  local chunk
  for chunk in $(grep -oE 'assets/[A-Za-z0-9_.-]+\.js' <<<"$html$js" | sort -u); do
    curl -fsS --max-time 30 "$1/$chunk" 2>/dev/null | grep -F "$api" >/dev/null && return 0
  done
  return 1
}
for url in "$@"; do
  for i in 1 2 3 4 5 6; do
    portal "${url%/}" && { echo "Portal ok: $url"; break; }
    [ "$i" = 6 ] && fail "portal $url"
    sleep 5
  done
done
