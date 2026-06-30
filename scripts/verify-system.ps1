# Read-only verification script for the healthcare booking project.
# This script does not apply YAML, restart deployments, delete resources, or modify PostgreSQL data.

$ErrorActionPreference = "Continue"

function Show-Json {
  param(
    [Parameter(Mandatory = $true)]
    [AllowNull()]
    [object]$Value
  )

  $Value | ConvertTo-Json -Depth 8
}

# Lightweight PASS/FAIL helper for read-only HTTP checks.
function Test-Endpoint {
  param(
    [Parameter(Mandatory = $true)][string]$Label,
    [Parameter(Mandatory = $true)][string]$Url
  )

  try {
    $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 10
    Write-Host "[PASS] $Label ($Url) -> HTTP $($response.StatusCode)"
  } catch {
    Write-Host "[FAIL] $Label ($Url) -> $($_.Exception.Message)"
  }
}

Write-Host "=== Healthcare Booking System Verification ==="
Write-Host "Project root: $(Get-Location)"
Write-Host "Time: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss K')"
Write-Host ""

Write-Host "=== Pods ==="
kubectl get pods -l app=appointment-service -o wide
kubectl get pods -l app=healthcare-frontend -o wide
kubectl get pods -l app=notification-service -o wide
kubectl get pods -l app=redis -o wide
kubectl get pods -l app=rabbitmq -o wide
kubectl get pods -l app=prometheus -o wide
kubectl get pods -l app=grafana -o wide
kubectl get pod postgres-0 -o wide

Write-Host ""
Write-Host "=== Services ==="
kubectl get svc appointment-service
kubectl get svc healthcare-frontend
kubectl get svc notification-service
kubectl get svc redis
kubectl get svc rabbitmq
kubectl get svc rabbitmq-management
kubectl get svc prometheus
kubectl get svc grafana
kubectl get svc postgres

Write-Host ""
Write-Host "=== PVC ==="
kubectl get pvc postgres-storage-postgres-0

Write-Host ""
Write-Host "=== HPA ==="
kubectl get hpa appointment-service-hpa

Write-Host ""
Write-Host "=== PodDisruptionBudgets ==="
kubectl get pdb appointment-service-pdb
kubectl get pdb healthcare-frontend-pdb
kubectl get pdb notification-service-pdb
kubectl get pdb rabbitmq-pdb

Write-Host ""
Write-Host "=== Frontend HTTP 200 ==="
try {
  $FrontendStatus = (Invoke-WebRequest -Uri http://localhost:30080 -UseBasicParsing -TimeoutSec 10).StatusCode
  Write-Host "Frontend status code: $FrontendStatus"
} catch {
  Write-Warning "Frontend HTTP check failed: $($_.Exception.Message)"
}

Write-Host ""
Write-Host "=== Backend /live ==="
try {
  $Live = Invoke-RestMethod http://localhost:30007/live
  Show-Json $Live
} catch {
  Write-Warning "Localhost NodePort liveness check failed. Trying in-pod fallback."
  kubectl exec deploy/appointment-service -- node -e "fetch('http://localhost:3000/live').then(r=>r.json()).then(j=>console.log(JSON.stringify(j,null,2))).catch(e=>{console.error(e);process.exit(1)})"
}

Write-Host ""
Write-Host "=== Backend /ready ==="
try {
  $Ready = Invoke-RestMethod http://localhost:30007/ready
  Show-Json $Ready
} catch {
  Write-Warning "Localhost NodePort readiness check failed. Trying in-pod fallback."
  kubectl exec deploy/appointment-service -- node -e "fetch('http://localhost:3000/ready').then(r=>r.json()).then(j=>console.log(JSON.stringify(j,null,2))).catch(e=>{console.error(e);process.exit(1)})"
}

Write-Host ""
Write-Host "=== Backend /health ==="
try {
  $Health = Invoke-RestMethod http://localhost:30007/health
  Show-Json $Health
} catch {
  Write-Warning "Localhost NodePort health check failed. Trying in-pod fallback."
  kubectl exec deploy/appointment-service -- node -e "fetch('http://localhost:3000/health').then(r=>r.json()).then(j=>console.log(JSON.stringify(j,null,2))).catch(e=>{console.error(e);process.exit(1)})"
}

Write-Host ""
Write-Host "=== Backend /appointments ==="
try {
  $Appointments = Invoke-RestMethod http://localhost:30007/appointments
  Show-Json $Appointments
} catch {
  Write-Warning "Localhost NodePort appointments check failed. Trying in-pod fallback."
  kubectl exec deploy/appointment-service -- node -e "fetch('http://localhost:3000/appointments').then(r=>r.json()).then(j=>console.log(JSON.stringify(j,null,2))).catch(e=>{console.error(e);process.exit(1)})"
}

Write-Host ""
Write-Host "=== Backend /specialists ==="
try {
  $SpecialistsResponse = Invoke-WebRequest -Uri http://localhost:30007/specialists -UseBasicParsing -TimeoutSec 10
  Write-Host "[PASS] /specialists -> HTTP $($SpecialistsResponse.StatusCode), X-Cache: $($SpecialistsResponse.Headers['X-Cache'])"
  $Specialists = $SpecialistsResponse.Content | ConvertFrom-Json
  Show-Json $Specialists
} catch {
  Write-Warning "Localhost NodePort specialists check failed. Trying in-pod fallback."
  kubectl exec deploy/appointment-service -- node -e "fetch('http://localhost:3000/specialists').then(r=>r.json()).then(j=>console.log(JSON.stringify(j,null,2))).catch(e=>{console.error(e);process.exit(1)})"
}

Write-Host ""
Write-Host "=== Backend /cache/status ==="
try {
  $CacheStatus = Invoke-RestMethod http://localhost:30007/cache/status
  Show-Json $CacheStatus
} catch {
  Write-Warning "Localhost NodePort cache status check failed. Trying in-pod fallback."
  kubectl exec deploy/appointment-service -- node -e "fetch('http://localhost:3000/cache/status').then(r=>r.json()).then(j=>console.log(JSON.stringify(j,null,2))).catch(e=>{console.error(e);process.exit(1)})"
}

Write-Host ""
Write-Host "=== Backend /rate-limit/status ==="
try {
  $RateLimitStatus = Invoke-RestMethod http://localhost:30007/rate-limit/status
  Show-Json $RateLimitStatus
} catch {
  Write-Warning "Localhost NodePort rate-limit status check failed. Trying in-pod fallback."
  kubectl exec deploy/appointment-service -- node -e "fetch('http://localhost:3000/rate-limit/status').then(r=>r.json()).then(j=>console.log(JSON.stringify(j,null,2))).catch(e=>{console.error(e);process.exit(1)})"
}

Write-Host ""
Write-Host "=== Backend /queue/status ==="
try {
  $QueueStatus = Invoke-RestMethod http://localhost:30007/queue/status
  Show-Json $QueueStatus
} catch {
  Write-Warning "Localhost NodePort queue status check failed. Trying in-pod fallback."
  kubectl exec deploy/appointment-service -- node -e "fetch('http://localhost:3000/queue/status').then(r=>r.json()).then(j=>console.log(JSON.stringify(j,null,2))).catch(e=>{console.error(e);process.exit(1)})"
}

Write-Host ""
Write-Host "=== Backend /stats ==="
try {
  $Stats = Invoke-RestMethod http://localhost:30007/stats
  Show-Json $Stats
} catch {
  Write-Warning "Localhost NodePort stats check failed. Trying in-pod fallback."
  kubectl exec deploy/appointment-service -- node -e "fetch('http://localhost:3000/stats').then(r=>r.json()).then(j=>console.log(JSON.stringify(j,null,2))).catch(e=>{console.error(e);process.exit(1)})"
}

Write-Host ""
Write-Host "=== Backend /patients ==="
try {
  $Patients = Invoke-RestMethod http://localhost:30007/patients
  Show-Json $Patients
} catch {
  Write-Warning "Localhost NodePort patients check failed. Trying in-pod fallback."
  kubectl exec deploy/appointment-service -- node -e "fetch('http://localhost:3000/patients').then(r=>r.json()).then(j=>console.log(JSON.stringify(j,null,2))).catch(e=>{console.error(e);process.exit(1)})"
}

Write-Host ""
Write-Host "=== Backend /doctors ==="
try {
  $Doctors = Invoke-RestMethod http://localhost:30007/doctors
  Show-Json $Doctors
} catch {
  Write-Warning "Localhost NodePort doctors check failed. Trying in-pod fallback."
  kubectl exec deploy/appointment-service -- node -e "fetch('http://localhost:3000/doctors').then(r=>r.json()).then(j=>console.log(JSON.stringify(j,null,2))).catch(e=>{console.error(e);process.exit(1)})"
}

Write-Host ""
Write-Host "=== Backend Auth Scaffold ==="
$DemoAdminUser = if ([string]::IsNullOrWhiteSpace($env:DEMO_ADMIN_USER)) { "replace-with-demo-admin-user" } else { $env:DEMO_ADMIN_USER }
$DemoAdminPassword = if ([string]::IsNullOrWhiteSpace($env:DEMO_ADMIN_PASSWORD)) { "replace-with-demo-admin-password" } else { $env:DEMO_ADMIN_PASSWORD }
$AuthLoginBody = @{ username = $DemoAdminUser; password = $DemoAdminPassword } | ConvertTo-Json -Compress

try {
  $AuthStatus = Invoke-RestMethod http://localhost:30007/auth/status
  Show-Json $AuthStatus
  $Login = Invoke-RestMethod -Method Post -Uri http://localhost:30007/auth/login -ContentType "application/json" -Body $AuthLoginBody
  $AdminSummary = Invoke-RestMethod -Uri http://localhost:30007/admin/system-summary -Headers @{ Authorization = "Bearer $($Login.token)" }
  Show-Json $AdminSummary
  $SessionLogin = Invoke-RestMethod -Method Post -Uri http://localhost:30007/auth/session/login -ContentType "application/json" -Body $AuthLoginBody
  $SessionStatus = Invoke-RestMethod -Uri http://localhost:30007/auth/session/status -Headers @{ "X-Session-Id" = $SessionLogin.sessionId }
  $SessionLogout = Invoke-RestMethod -Method Post -Uri http://localhost:30007/auth/session/logout -Headers @{ "X-Session-Id" = $SessionLogin.sessionId }
  Show-Json $SessionStatus
  Show-Json $SessionLogout
} catch {
  Write-Host "[FAIL] auth scaffold -> $($_.Exception.Message)"
}

Write-Host ""
Write-Host "=== Backend /metrics ==="
try {
  $Metrics = Invoke-WebRequest -Uri http://localhost:30007/metrics -UseBasicParsing -TimeoutSec 10
  Write-Host "[PASS] /metrics -> HTTP $($Metrics.StatusCode), Content-Type: $($Metrics.Headers['Content-Type'])"
  ($Metrics.Content -split "`n" | Where-Object { $_ -notmatch '^#' -and $_.Trim() -ne '' } | Select-Object -First 8) | ForEach-Object { Write-Host "  $_" }
} catch {
  Write-Host "[FAIL] /metrics -> $($_.Exception.Message)"
}

Write-Host ""
Write-Host "=== Notification Service (internal ClusterIP) ==="
Write-Host "notification-service is internal only; checking /health from inside the cluster."
kubectl exec deploy/notification-service -- node -e "fetch('http://localhost:4000/health').then(r=>r.json()).then(j=>console.log('[PASS] notification /health ->', JSON.stringify(j))).catch(e=>{console.error('[FAIL] notification /health ->', e.message);process.exit(1)})"
kubectl exec deploy/notification-service -- node -e "fetch('http://localhost:4000/queue/status').then(r=>r.json()).then(j=>console.log('[PASS] notification /queue/status ->', JSON.stringify(j))).catch(e=>{console.error('[FAIL] notification /queue/status ->', e.message);process.exit(1)})"

Write-Host ""
Write-Host "=== RabbitMQ Diagnostics ==="
kubectl exec rabbitmq-0 -- rabbitmq-diagnostics -q ping

Write-Host ""
Write-Host "=== Prometheus/Grafana ==="
try {
  $Prometheus = Invoke-RestMethod "http://localhost:30090/api/v1/query?query=healthcare_appointments_total"
  Show-Json $Prometheus
} catch {
  Write-Host "[FAIL] Prometheus query -> $($_.Exception.Message)"
}
try {
  $Grafana = Invoke-RestMethod http://localhost:30300/api/health
  Show-Json $Grafana
} catch {
  Write-Host "[FAIL] Grafana health -> $($_.Exception.Message)"
}

Write-Host ""
Write-Host "=== Quick PASS/FAIL summary (HTTP endpoints) ==="
Test-Endpoint "Frontend" "http://localhost:30080"
Test-Endpoint "Backend /live" "http://localhost:30007/live"
Test-Endpoint "Backend /ready" "http://localhost:30007/ready"
Test-Endpoint "Backend /health" "http://localhost:30007/health"
Test-Endpoint "Backend /patients" "http://localhost:30007/patients"
Test-Endpoint "Backend /doctors" "http://localhost:30007/doctors"
Test-Endpoint "Backend /auth/status" "http://localhost:30007/auth/status"
Test-Endpoint "Backend /auth/session/status" "http://localhost:30007/auth/session/status"
Test-Endpoint "Backend /cache/status" "http://localhost:30007/cache/status"
Test-Endpoint "Backend /rate-limit/status" "http://localhost:30007/rate-limit/status"
Test-Endpoint "Backend /queue/status" "http://localhost:30007/queue/status"
Test-Endpoint "Backend /metrics" "http://localhost:30007/metrics"
Test-Endpoint "Prometheus" "http://localhost:30090/-/ready"
Test-Endpoint "Grafana" "http://localhost:30300/api/health"

Write-Host ""
Write-Host "=== PostgreSQL SELECT ==="
kubectl exec postgres-0 -- psql -U user -d healthcare -c "SELECT * FROM appointments;"

Write-Host ""
Write-Host "=== Probe Details ==="
kubectl describe pod -l app=appointment-service
kubectl describe pod -l app=healthcare-frontend
kubectl describe pod -l app=notification-service
kubectl describe pod -l app=rabbitmq
