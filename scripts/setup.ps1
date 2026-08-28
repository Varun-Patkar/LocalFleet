#requires -Version 5.1
# LocalFleet one-command setup (Windows).
$ErrorActionPreference = "Stop"

Set-Location (Join-Path $PSScriptRoot "..")

function Invoke-Native {
    param(
        [Parameter(Mandatory = $true)]
        [scriptblock]$Command,
        [Parameter(Mandatory = $true)]
        [string]$FailureMessage
    )

    & $Command
    if ($LASTEXITCODE -ne 0) {
        throw $FailureMessage
    }
}

try {

Write-Host "==> Checking prerequisites"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js is not installed. Install Node.js >= 22 from https://nodejs.org"
    exit 1
}

$nodeMajor = [int](node -p "process.versions.node.split('.')[0]")
if ($nodeMajor -lt 22) {
    Write-Error "Node.js >= 22 required, found $(node -v)."
    exit 1
}
Write-Host "    node $(node -v)"

if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    Write-Host "    pnpm not found; enabling via corepack"
    corepack enable
    corepack prepare pnpm@latest --activate
}
Write-Host "    pnpm $(pnpm -v)"

docker info *> $null
if ($LASTEXITCODE -ne 0) {
    Write-Error "Docker is not running. Start Docker Desktop and retry."
    exit 1
}
Write-Host "    docker ok"

Write-Host "==> Installing dependencies"
Invoke-Native -Command { pnpm install } -FailureMessage "pnpm install failed."

Write-Host "==> Building web bundle"
Invoke-Native -Command { pnpm build:web } -FailureMessage "pnpm build:web failed."

Write-Host "==> Building desktop container image"
Invoke-Native -Command { docker build -t localfleet/xfce-desktop:mvp -f docker/Dockerfile . } -FailureMessage "docker build failed."

Write-Host "==> Starting LocalFleet"
Invoke-Native -Command { pnpm start:detached } -FailureMessage "pnpm start:detached failed."

} catch {
    Write-Error ($_ | Out-String)
    if ($env:LOCALFLEET_NONINTERACTIVE -ne "1") {
        Read-Host "LocalFleet failed to start. Press Enter to close"
    }
    exit 1
}
