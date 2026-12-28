# Optional supervised HPA load demo.
# This script hits only /load?durationMs=5000.
# It uses limited parallelism and a bounded number of rounds.
# It never deletes anything and never touches PostgreSQL.
# Run only when you are watching the cluster and want to demonstrate HPA behaviour.

$ErrorActionPreference = "Continue"

$Url = "http://localhost:30007/load?durationMs=5000"
$ParallelRequests = 8
$MaxRounds = 6
$SleepSeconds = 30
$AllJobs = @()

Write-Host "Optional HPA load demo"
Write-Host "Target URL: $Url"
Write-Host "Parallel requests per round: $ParallelRequests"
Write-Host "Maximum rounds: $MaxRounds"
Write-Host "This script is bounded and should be supervised."
Write-Host ""

kubectl get hpa appointment-service-hpa
kubectl get pods -l app=appointment-service -o wide

for ($Round = 1; $Round -le $MaxRounds; $Round++) {
  Write-Host ""
  Write-Host "=== Round $Round ==="

  $RoundJobs = 1..$ParallelRequests | ForEach-Object {
    Start-Job -ScriptBlock {
      param($RequestUrl, $JobNumber, $RoundNumber)
      try {
        $Result = Invoke-RestMethod -Uri $RequestUrl -TimeoutSec 90
        "round=$RoundNumber job=$JobNumber status=ok pod=$($Result.podName) actualDurationMs=$($Result.actualDurationMs)"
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

  if ([int]$ReplicaText -ge 2) {
    Write-Host "HPA reached at least 2 replicas. Stopping new load rounds."
    break
  }
}

Write-Host ""
Write-Host "Waiting for load jobs to complete..."
Wait-Job -Job $AllJobs -Timeout 150 | Out-Null
Receive-Job -Job $AllJobs

Write-Host ""
Write-Host "Final HPA status:"
kubectl get hpa appointment-service-hpa
kubectl get pods -l app=appointment-service -o wide

Write-Host "HPA load demo complete."
