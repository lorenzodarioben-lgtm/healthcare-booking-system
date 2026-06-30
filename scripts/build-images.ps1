# Build local Docker images for Docker Desktop Kubernetes.
# Run only when source changes.
# Docker Desktop must be running.

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot

Write-Host "Building appointment-service:latest"
Push-Location (Join-Path $ProjectRoot "appointment-service")
docker build -t appointment-service .
Pop-Location

Write-Host "Building healthcare-frontend:latest"
Push-Location (Join-Path $ProjectRoot "frontend")
docker build -t healthcare-frontend .
Pop-Location

Write-Host "Building notification-service:latest"
Push-Location (Join-Path $ProjectRoot "notification-service")
docker build -t notification-service .
Pop-Location

Write-Host "Redis image required for local Kubernetes cache:"
Write-Host "  docker pull redis:7-alpine"
Write-Host "This script does not pull images automatically."

Write-Host "Image builds completed."
