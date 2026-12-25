# Build local Docker images for Docker Desktop Kubernetes.
# Run only when source changes.
# Docker Desktop must be running.

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot

function Invoke-DockerBuild {
  param([string]$Tag, [string]$Path)
  Write-Host "Building ${Tag}:latest"
  Push-Location $Path
  try {
    docker build -t $Tag .
    if ($LASTEXITCODE -ne 0) { throw "docker build failed for $Tag (exit $LASTEXITCODE)" }
  } finally {
    Pop-Location
  }
}

Invoke-DockerBuild -Tag "appointment-service" -Path (Join-Path $ProjectRoot "appointment-service")
Invoke-DockerBuild -Tag "healthcare-frontend" -Path (Join-Path $ProjectRoot "frontend")
Invoke-DockerBuild -Tag "notification-service" -Path (Join-Path $ProjectRoot "notification-service")

Write-Host "Image builds completed."
