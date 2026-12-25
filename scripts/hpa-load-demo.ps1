# Optional supervised HPA load demo.
# Sends bounded parallel read traffic against GET /doctors and /openings.
# It never writes to or deletes from PostgreSQL.
# Run only when you are watching the cluster and want to demonstrate HPA behaviour.

[CmdletBinding()]
param(
  [string]$ApiBaseUrl = "http://localhost:30007",
  [int]$ParallelRequests = 8,
  [int]$MaxRounds = 6,
  [int]$SleepSeconds = 30
)

$ErrorActionPreference = "Continue"
$Url = "$ApiBaseUrl/doctors?page=1&pageSize=20"
$AllJobs = @()

Write-Host "Optional HPA load demo"
Write-Host "Target URL: $Url"
Write-Host "Parallel requests per round: $ParallelRequests"
Write-Host "Maximum rounds: $MaxRounds"
Write-Host "This script is bounded and should be supervised."
Write-Host ""

kubectl get hpa appointment-service-hpa
kubectl get pods -l app=appointment-service -o wide

try {
  for ($Round = 1; $Round -le $MaxRounds; $Round++) {
    Write-Host ""
    Write-Host "=== Round $Round ==="

    $RoundJobs = 1..$ParallelRequests | ForEach-Object {
      Start-Job -ScriptBlock {
        param($RequestUrl, $JobNumber, $RoundNumber)
        try {
          $Result = Invoke-RestMethod -Uri $RequestUrl -TimeoutSec 30
          "round=$RoundNumber job=$JobNumber status=ok doctors=$($Result.Count)"
        } catch {
          "round=$RoundNumber job=$JobNumber status=error message=$($_.Exception.Message)"
        }
      } -ArgumentList $Url, $_, $Round
    }

    $AllJobs += $RoundJobs
    Start-Sleep -Seconds $SleepSeconds

    kubectl get hpa appointment-service-hpa
    kubectl get pods -l app=appointment-service -o wide

    $ReplicaText = kubectl get hpa appointment-service-hpa -o jsonpath='{.status.currentReplicas}'
    Write-Host "Current replicas reported by HPA: $ReplicaText"

    if ($ReplicaText -match '^\d+$' -and [int]$ReplicaText -ge 2) {
      Write-Host "HPA reached at least 2 replicas. Stopping new load rounds."
      break
    }
  }

  Write-Host ""
  Write-Host "Waiting for load jobs to complete..."
  Wait-Job -Job $AllJobs -Timeout 90 | Out-Null
  Receive-Job -Job $AllJobs
} finally {
  if ($AllJobs.Count -gt 0) {
    Remove-Job -Job $AllJobs -Force -ErrorAction SilentlyContinue
  }
}

Write-Host ""
Write-Host "Final HPA status:"
kubectl get hpa appointment-service-hpa
kubectl get pods -l app=appointment-service -o wide

Write-Host "HPA load demo complete."
