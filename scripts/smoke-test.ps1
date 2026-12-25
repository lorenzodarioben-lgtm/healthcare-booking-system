[CmdletBinding()]
param(
  [string]$ApiBaseUrl = "http://localhost:30007",
  [string]$FrontendUrl = "http://localhost:30080"
)

$ErrorActionPreference = "Stop"

function Test-JsonEndpoint {
  param([string]$Name, [string]$Url)
  try {
    $response = Invoke-RestMethod -Uri $Url -TimeoutSec 10
    Write-Host "[PASS] $Name -> $($response.status)"
  }
  catch {
    throw "[FAIL] $Name at ${Url}: $($_.Exception.Message)"
  }
}

Test-JsonEndpoint "API liveness" "$ApiBaseUrl/live"
Test-JsonEndpoint "API readiness" "$ApiBaseUrl/ready"
Test-JsonEndpoint "API health" "$ApiBaseUrl/health"
Test-JsonEndpoint "Clinician directory" "$ApiBaseUrl/doctors?page=1&pageSize=5"

try {
  $page = Invoke-WebRequest -Uri $FrontendUrl -TimeoutSec 10 -UseBasicParsing
  if ($page.StatusCode -ne 200 -or $page.Content -notmatch 'Harbour Health' -or $page.Content -notmatch '/assets/index-') {
    throw "Unexpected patient workspace response"
  }
  Write-Host "[PASS] Patient workspace"
}
catch {
  throw "[FAIL] Patient workspace at ${FrontendUrl}: $($_.Exception.Message)"
}

Write-Host "Smoke check passed. Create a patient and administrator account separately to exercise authenticated role workflows."
