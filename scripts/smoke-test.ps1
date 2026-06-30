# Read-only smoke test for the healthcare booking project.
# This script does not apply manifests, restart deployments, delete resources, or modify data.

$ErrorActionPreference = "Continue"
$Failures = 0

function Pass {
  param([string]$Message)
  Write-Host "[PASS] $Message"
}

function Fail {
  param([string]$Message)
  $script:Failures += 1
  Write-Host "[FAIL] $Message"
}

function Test-Command {
  param(
    [string]$Label,
    [scriptblock]$Command
  )

  try {
    $output = & $Command 2>&1

    if ($LASTEXITCODE -ne 0) {
      Fail "$Label -> $output"
      return $null
    }

    Pass $Label
    return $output
  } catch {
    Fail "$Label -> $($_.Exception.Message)"
    return $null
  }
}

function Test-HttpStatus {
  param(
    [string]$Label,
    [string]$Url
  )

  try {
    $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 10
    if ($response.StatusCode -eq 200) {
      Pass "$Label -> HTTP 200"
      return $response
    }

    Fail "$Label -> HTTP $($response.StatusCode)"
    return $response
  } catch {
    Fail "$Label -> $($_.Exception.Message)"
    return $null
  }
}

function Test-RestJson {
  param(
    [string]$Label,
    [string]$Url
  )

  try {
    $response = Invoke-RestMethod -Uri $Url -TimeoutSec 10
    Pass $Label
    return $response
  } catch {
    Fail "$Label -> $($_.Exception.Message)"
    return $null
  }
}

Write-Host "=== Healthcare Booking Smoke Test ==="
Write-Host "Time: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss K')"
Write-Host ""

Test-Command "appointment-service pod exists" { kubectl get pods -l app=appointment-service --no-headers }
Test-Command "healthcare-frontend pod exists" { kubectl get pods -l app=healthcare-frontend --no-headers }
Test-Command "notification-service pod exists" { kubectl get pods -l app=notification-service --no-headers }
Test-Command "redis pod exists" { kubectl get pods -l app=redis --no-headers }
Test-Command "rabbitmq pod exists" { kubectl get pods -l app=rabbitmq --no-headers }
Test-Command "prometheus pod exists" { kubectl get pods -l app=prometheus --no-headers }
Test-Command "grafana pod exists" { kubectl get pods -l app=grafana --no-headers }
Test-Command "postgres-0 pod exists" { kubectl get pod postgres-0 --no-headers }

Test-Command "appointment-service Service exists" { kubectl get svc appointment-service --no-headers }
Test-Command "healthcare-frontend Service exists" { kubectl get svc healthcare-frontend --no-headers }
Test-Command "notification-service Service exists" { kubectl get svc notification-service --no-headers }
Test-Command "redis Service exists" { kubectl get svc redis --no-headers }
Test-Command "rabbitmq Service exists" { kubectl get svc rabbitmq --no-headers }
Test-Command "rabbitmq-management Service exists" { kubectl get svc rabbitmq-management --no-headers }
Test-Command "prometheus Service exists" { kubectl get svc prometheus --no-headers }
Test-Command "grafana Service exists" { kubectl get svc grafana --no-headers }
Test-Command "postgres Service exists" { kubectl get svc postgres --no-headers }

Test-Command "PostgreSQL PVC exists" { kubectl get pvc postgres-storage-postgres-0 --no-headers }
Test-Command "HPA exists" { kubectl get hpa appointment-service-hpa --no-headers }
Test-Command "PDBs exist" { kubectl get pdb appointment-service-pdb healthcare-frontend-pdb notification-service-pdb rabbitmq-pdb --no-headers }
Test-Command "RBAC can read ConfigMaps" { kubectl auth can-i get configmaps --as=system:serviceaccount:default:appointment-service-sa }

Test-HttpStatus "Frontend" "http://localhost:30080" | Out-Null

$health = Test-RestJson "Backend /health" "http://localhost:30007/health"
if ($health -and $health.database -eq "connected" -and $health.dbHost -eq "postgres") {
  Pass "Backend reports PostgreSQL connected through dbHost=postgres"
} else {
  Fail "Backend health did not report database connected through postgres"
}

$ready = Test-RestJson "Backend /ready" "http://localhost:30007/ready"
if ($ready -and $ready.status -eq "ready") {
  Pass "Backend readiness is ready"
} else {
  Fail "Backend readiness was not ready"
}

$appointments = Test-RestJson "Backend /appointments" "http://localhost:30007/appointments"
if ($appointments -and $appointments.Count -ge 3) {
  $names = @($appointments | ForEach-Object { $_.patientName })
  if ($names -contains "John Smith" -and $names -contains "Sarah Lee" -and $names -contains "Michael Brown") {
    Pass "Original three appointments are present"
  } else {
    Fail "Original three appointments were not all present"
  }
} else {
  Fail "Appointments endpoint did not return at least three rows"
}

$patients = Test-RestJson "Backend /patients" "http://localhost:30007/patients"
if ($patients -and $patients.Count -ge 3) {
  $patientNames = @($patients | ForEach-Object { $_.fullName })
  if ($patientNames -contains "John Smith" -and $patientNames -contains "Sarah Lee" -and $patientNames -contains "Michael Brown") {
    Pass "Patient registry contains seeded patient records"
  } else {
    Fail "Patient registry did not contain expected seeded records"
  }
} else {
  Fail "Patients endpoint did not return expected seeded rows"
}

$doctors = Test-RestJson "Backend /doctors" "http://localhost:30007/doctors"
if ($doctors -and $doctors.Count -ge 4) {
  $doctorNames = @($doctors | ForEach-Object { $_.fullName })
  if ($doctorNames -contains "Dr Emily Carter" -and $doctorNames -contains "Dr Daniel Lee") {
    Pass "Doctor registry contains seeded doctor records"
  } else {
    Fail "Doctor registry did not contain expected seeded records"
  }
} else {
  Fail "Doctors endpoint did not return expected seeded rows"
}

$authStatus = Test-RestJson "Backend /auth/status" "http://localhost:30007/auth/status"
if (
  $authStatus -and
  $authStatus.enabled -eq $true -and
  $authStatus.authRequiredForCrud -eq $false -and
  $authStatus.redisSessions.enabled -eq $true
) {
  Pass "Auth scaffold enabled while CRUD remains open for the demo"
} else {
  Fail "Auth status did not report expected scaffold settings"
}

$DemoAdminUser = if ([string]::IsNullOrWhiteSpace($env:DEMO_ADMIN_USER)) { "replace-with-demo-admin-user" } else { $env:DEMO_ADMIN_USER }
$DemoAdminPassword = if ([string]::IsNullOrWhiteSpace($env:DEMO_ADMIN_PASSWORD)) { "replace-with-demo-admin-password" } else { $env:DEMO_ADMIN_PASSWORD }
$AuthLoginBody = @{ username = $DemoAdminUser; password = $DemoAdminPassword } | ConvertTo-Json -Compress

try {
  $login = Invoke-RestMethod -Method Post -Uri "http://localhost:30007/auth/login" -ContentType "application/json" -Body $AuthLoginBody -TimeoutSec 10
  $adminSummary = Invoke-RestMethod -Uri "http://localhost:30007/admin/system-summary" -Headers @{ Authorization = "Bearer $($login.token)" } -TimeoutSec 10

  if ($adminSummary -and $adminSummary.auth.currentRole -eq "admin" -and $adminSummary.services.databaseHost -eq "postgres") {
    Pass "Protected admin endpoint accepts a valid bearer token"
  } else {
    Fail "Protected admin endpoint did not return expected admin summary"
  }
} catch {
  Fail "Auth login/admin verification failed -> $($_.Exception.Message)"
}

try {
  $sessionLogin = Invoke-RestMethod -Method Post -Uri "http://localhost:30007/auth/session/login" -ContentType "application/json" -Body $AuthLoginBody -TimeoutSec 10
  $sessionStatus = Invoke-RestMethod -Uri "http://localhost:30007/auth/session/status" -Headers @{ "X-Session-Id" = $sessionLogin.sessionId } -TimeoutSec 10
  $sessionLogout = Invoke-RestMethod -Method Post -Uri "http://localhost:30007/auth/session/logout" -Headers @{ "X-Session-Id" = $sessionLogin.sessionId } -TimeoutSec 10

  if (
    $sessionLogin.storage.type -eq "redis" -and
    $sessionStatus.authenticated -eq $true -and
    $sessionStatus.redis.connected -eq $true -and
    $sessionLogout.deleted -eq $true
  ) {
    Pass "Redis-backed session login/status/logout works"
  } else {
    Fail "Redis-backed session flow did not return expected values"
  }
} catch {
  Fail "Redis-backed session flow failed -> $($_.Exception.Message)"
}

$stats = Test-RestJson "Backend /stats" "http://localhost:30007/stats"
if ($stats -and $stats.totalAppointments -ge 3 -and $stats.databaseStatus -eq "connected") {
  Pass "Stats endpoint reports connected database and appointment count"
} else {
  Fail "Stats endpoint did not report expected connected state"
}

$cacheStatus = Test-RestJson "Backend /cache/status" "http://localhost:30007/cache/status"
if ($cacheStatus -and $cacheStatus.enabled -eq $true -and $cacheStatus.connected -eq $true) {
  Pass "Redis cache status is enabled and connected"
} else {
  Fail "Redis cache status was not enabled and connected"
}

$rateLimitStatus = Test-RestJson "Backend /rate-limit/status" "http://localhost:30007/rate-limit/status"
if (
  $rateLimitStatus -and
  $rateLimitStatus.enabled -eq $true -and
  $rateLimitStatus.failOpen -eq $true -and
  $rateLimitStatus.redisEnabled -eq $true -and
  $rateLimitStatus.redisConnected -eq $true -and
  $rateLimitStatus.protectedRoutes.Count -ge 4
) {
  Pass "Redis-backed rate limiting is enabled, fail-open, and connected"
} else {
  Fail "Rate limit status did not report expected enabled/fail-open/Redis-connected state"
}

$queueStatus = Test-RestJson "Backend /queue/status" "http://localhost:30007/queue/status"
if ($queueStatus -and $queueStatus.enabled -eq $true -and $queueStatus.connected -eq $true -and $queueStatus.failOpen -eq $true) {
  Pass "RabbitMQ queue status is enabled, connected, and fail-open"
} else {
  Fail "RabbitMQ queue status did not report expected enabled/connected/fail-open state"
}

$specialists = Test-HttpStatus "Backend /specialists" "http://localhost:30007/specialists"
if ($specialists -and $specialists.Headers["X-Cache"]) {
  Pass "Specialists endpoint returned X-Cache=$($specialists.Headers["X-Cache"])"
} else {
  Fail "Specialists endpoint did not return X-Cache header"
}

$metrics = Test-HttpStatus "Backend /metrics" "http://localhost:30007/metrics"
if ($metrics -and $metrics.Content -match "healthcare_appointments_total" -and $metrics.Content -match "healthcare_database_connected 1") {
  Pass "Metrics endpoint contains appointment and database metrics"
} else {
  Fail "Metrics endpoint missing expected metric lines"
}

Test-Command "Notification service internal /health" {
  kubectl exec deploy/notification-service -- node -e "fetch('http://localhost:4000/health').then(r=>r.json()).then(j=>{if(j.status!=='OK')process.exit(1); console.log(JSON.stringify(j));})"
}

Test-Command "Notification service RabbitMQ consumer status" {
  kubectl exec deploy/notification-service -- node -e "fetch('http://localhost:4000/queue/status').then(r=>r.json()).then(j=>{if(!j.enabled)process.exit(1); console.log(JSON.stringify(j));})"
}

Test-Command "Redis cache key readable" {
  kubectl exec deploy/redis -- redis-cli GET healthcare:specialists
}

Test-Command "RabbitMQ diagnostics ping" {
  kubectl exec rabbitmq-0 -- rabbitmq-diagnostics -q ping
}

$prometheusQuery = Test-RestJson "Prometheus query healthcare_appointments_total" "http://localhost:30090/api/v1/query?query=healthcare_appointments_total"
if ($prometheusQuery -and $prometheusQuery.status -eq "success") {
  Pass "Prometheus is scraping backend metrics"
} else {
  Fail "Prometheus query did not return success"
}

$grafanaHealth = Test-RestJson "Grafana /api/health" "http://localhost:30300/api/health"
if ($grafanaHealth -and $grafanaHealth.database -eq "ok") {
  Pass "Grafana health reports database ok"
} else {
  Fail "Grafana health did not report database ok"
}

Write-Host ""
if ($Failures -eq 0) {
  Write-Host "SMOKE TEST PASSED"
  exit 0
}

Write-Host "SMOKE TEST FAILED with $Failures failure(s)"
exit 1
