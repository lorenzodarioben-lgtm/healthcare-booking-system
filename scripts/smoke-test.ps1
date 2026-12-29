[CmdletBinding()]
param(
  [string]$ApiBaseUrl = "http://localhost:30007",
  [string]$GatewayUrl = "http://localhost:30080"
)

$ErrorActionPreference = "Stop"

function Test-JsonEndpoint {
  param([string]$Name, [string]$Url)
  try {
    $response = Invoke-RestMethod -Uri $Url -TimeoutSec 10
    Write-Host "[PASS] $Name $($response.status)"
  }
  catch {
    throw "[FAIL] $Name at ${Url}: $($_.Exception.Message)"
  }
}

Test-JsonEndpoint "API liveness" "$ApiBaseUrl/live"
Test-JsonEndpoint "API readiness" "$ApiBaseUrl/ready"
Test-JsonEndpoint "API health" "$ApiBaseUrl/health"
Test-JsonEndpoint "Clinician directory" "$ApiBaseUrl/doctors?page=1&pageSize=5"
Test-JsonEndpoint "API through the gateway" "$GatewayUrl/api/ready"

# /healthz answers for the gateway alone; the other addresses are the site itself.
try {
  $health = Invoke-WebRequest -Uri "$GatewayUrl/healthz" -TimeoutSec 10 -UseBasicParsing
  if ($health.StatusCode -ne 200 -or "$($health.Content)".Trim() -ne "ok") { throw "Unexpected gateway health response" }
  Write-Host "[PASS] Gateway health"
  foreach ($page in "/", "/book", "/admin", "/observatory") {
    $site = Invoke-WebRequest -Uri "$GatewayUrl$page" -TimeoutSec 10 -UseBasicParsing
    if ($site.StatusCode -ne 200 -or $site.Content -notmatch "Harbour Health") { throw "$page is not the site" }
    Write-Host "[PASS] Site $page"
  }
}
catch {
  throw "[FAIL] Gateway health at ${GatewayUrl}: $($_.Exception.Message)"
}

Write-Host "Smoke check passed. It only reads; npm run verify:phase1 exercises signed-in bookings."
