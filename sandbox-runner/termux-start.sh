#!/usr/bin/env bash
set -euo pipefail

# Run NEXUS free Linux terminal runner locally (Android Termux, Linux, macOS)
# Expose publicly over HTTPS with: cloudflared tunnel --url http://localhost:8787

if [ -z "${SANDBOX_RUNNER_TOKEN:-}" ]; then
  if command -v openssl >/dev/null 2>&1; then
    export SANDBOX_RUNNER_TOKEN="$(openssl rand -hex 24)"
  else
    export SANDBOX_RUNNER_TOKEN="$(node -e 'console.log(require("crypto").randomBytes(24).toString("hex"))')"
  fi
  echo "Generated SANDBOX_RUNNER_TOKEN: $SANDBOX_RUNNER_TOKEN"
  echo "Save this exact value as Cloudflare Worker secret SANDBOX_RUNNER_TOKEN."
fi

DIR="$(cd "$(dirname "$0")" && pwd)"
export PORT="${PORT:-8787}"
export HOST="${HOST:-127.0.0.1}"
export SANDBOX_DATA_DIR="${SANDBOX_DATA_DIR:-$HOME/nexus-sandbox-data}"

exec node "$DIR/server.mjs"
