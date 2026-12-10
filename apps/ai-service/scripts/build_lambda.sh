#!/usr/bin/env bash
# Builds the AI service Lambda bundle (Python 3.13, arm64) into <repo>/.aws-build/ai-service.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
out="$here/../../.aws-build/ai-service"
pip="$here/.venv/bin/pip"
[ -x "$pip" ] || pip="pip3"

rm -rf "$out" && mkdir -p "$out"
"$pip" install -q -r "$here/requirements-lambda.txt" \
  --platform manylinux2014_aarch64 --implementation cp --python-version 3.13 \
  --only-binary=:all: --target "$out"
cp -r "$here/app" "$out/app"
find "$out" -name "__pycache__" -prune -exec rm -rf {} +
echo "AI service Lambda bundle ready: $out ($(du -sh "$out" | cut -f1))"
