#!/usr/bin/env bash
# Makes a deployment the live one: scripts/vercel-promote.sh <deployment-url>
# Needed after every deploy too, because Vercel stops moving the domain to new
# deployments once one has been rolled back. Reads VERCEL_TOKEN, VERCEL_ORG_ID
# and VERCEL_PROJECT_ID.
set -euo pipefail
if out=$(vercel promote "$1" --yes --token="$VERCEL_TOKEN" 2>&1) || grep -q "already the current production deployment" <<<"$out"; then
  echo "Live: $1"
else
  echo "$out"; exit 1
fi
