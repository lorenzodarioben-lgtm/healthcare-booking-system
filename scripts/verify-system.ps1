[CmdletBinding()]
param(
  [string]$ApiBaseUrl = "http://localhost:30007",
  [string]$FrontendUrl = "http://localhost:30080"
)

$ErrorActionPreference = "Stop"

& (Join-Path $PSScriptRoot "smoke-test.ps1") -ApiBaseUrl $ApiBaseUrl -FrontendUrl $FrontendUrl

$metrics = Invoke-WebRequest -Uri "$ApiBaseUrl/metrics" -TimeoutSec 10 -UseBasicParsing
if ($metrics.StatusCode -ne 200 -or $metrics.Content -notmatch "healthcare_http_requests_total") { throw "[FAIL] Prometheus metrics were not exposed" }
Write-Host "[PASS] Prometheus metrics"

$admin = Invoke-WebRequest -Uri "$FrontendUrl/admin.html" -TimeoutSec 10 -UseBasicParsing
if ($admin.StatusCode -ne 200 -or $admin.Content -notmatch '/assets/admin-') { throw "[FAIL] Administrator workspace was not served" }
Write-Host "[PASS] Administrator workspace separation"

$observatory = Invoke-WebRequest -Uri "$FrontendUrl/observatory.html" -TimeoutSec 10 -UseBasicParsing
if ($observatory.StatusCode -ne 200 -or $observatory.Content -notmatch '/assets/observatory-') { throw "[FAIL] Booking Observatory workspace was not served" }
Write-Host "[PASS] Booking Observatory separation"

$authStatus = Invoke-RestMethod -Uri "$ApiBaseUrl/auth/status" -TimeoutSec 10
if (-not $authStatus.enabled) { throw "[FAIL] JWT authentication is not configured" }
Write-Host "[PASS] JWT authentication configured"

Write-Host "Read-only system verification passed. It does not create accounts, bookings, or administrators."
