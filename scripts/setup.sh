#!/usr/bin/env bash
# LocalFleet one-command setup (macOS/Linux).
set -euo pipefail

cd "$(dirname "$0")/.."

echo "==> Checking prerequisites"

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js is not installed. Install Node.js >= 22 from https://nodejs.org" >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "ERROR: Node.js >= 22 required, found $(node -v)." >&2
  exit 1
fi
echo "    node $(node -v)"

if ! command -v pnpm >/dev/null 2>&1; then
  echo "    pnpm not found; enabling via corepack"
  corepack enable
  corepack prepare pnpm@latest --activate
fi
echo "    pnpm $(pnpm -v)"

if ! docker info >/dev/null 2>&1; then
  echo "ERROR: Docker is not running. Start Docker Desktop (or the Docker daemon) and retry." >&2
  exit 1
fi
echo "    docker ok"

echo "==> Installing dependencies"
pnpm install

echo "==> Building web bundle"
pnpm build:web

echo "==> Building desktop container image"
docker build -t localfleet/xfce-desktop:mvp -f docker/Dockerfile .

echo "==> Starting LocalFleet"
pnpm start:detached
