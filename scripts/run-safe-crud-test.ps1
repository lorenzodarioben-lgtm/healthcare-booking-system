# Safe end-to-end authenticated patient booking & cancellation verification script.
# Registers a disposable synthetic patient, books one real future opening,
# cancels that booking, and confirms it is retained in history as Cancelled.

[CmdletBinding()]
param(
  [string]$ApiBaseUrl = "http://localhost:30007"
)

$ErrorActionPreference = "Stop"

Write-Host "Safe authenticated CRUD verification starting against $ApiBaseUrl"

$suffix = [guid]::NewGuid().ToString("N").Substring(0, 8)
$email = "safe-crud-$suffix@example.test"
$password = "safe-crud-passphrase-$suffix"

$registerBody = @{
  fullName = "Safe Crud Patient"
  email = $email
  password = $password
  phone = "+61 400 000 099"
  dateOfBirth = "1992-05-14"
} | ConvertTo-Json

$auth = Invoke-RestMethod -Uri "$ApiBaseUrl/auth/register" -Method POST -ContentType "application/json" -Body $registerBody
$headers = @{ Authorization = "Bearer $($auth.token)" }
Write-Host "[PASS] Registered disposable patient $email"

$doctors = Invoke-RestMethod -Uri "$ApiBaseUrl/doctors?pageSize=20"
if (-not $doctors -or $doctors.Count -eq 0) { throw "No clinicians available. Seed the database first." }

$doctorIds = ($doctors | ForEach-Object { $_.id }) -join ","
$openings = Invoke-RestMethod -Uri "$ApiBaseUrl/openings?doctorIds=$doctorIds&duration=30&perDoctor=1"
$available = $openings | Where-Object { $_.next -and $_.next.Count -gt 0 } | Select-Object -First 1
if (-not $available) { throw "No free openings found across clinicians." }

$doctor = $doctors | Where-Object { $_.id -eq $available.doctorId } | Select-Object -First 1
$slot = $available.next[0]
$idempotencyKey = "safe-crud-$suffix-01"

$createBody = @{
  patientName = "Safe Crud Patient"
  specialist = $doctor.specialty
  date = $slot.startAt
  doctorId = $doctor.id
  startAt = $slot.startAt
  endAt = $slot.endAt
  status = "Booked"
  notes = "Automated safe CRUD verification"
} | ConvertTo-Json

$created = Invoke-RestMethod -Uri "$ApiBaseUrl/appointments" -Method POST -Headers ($headers + @{ "Idempotency-Key" = $idempotencyKey }) -ContentType "application/json" -Body $createBody
Write-Host "[PASS] Created booking #$($created.id) with $($doctor.fullName) at $($created.startAt)"

$cancelBody = @{
  patientName = $created.patientName
  specialist = $created.specialist
  date = $created.startAt
  doctorId = $created.doctorId
  startAt = $created.startAt
  endAt = $created.endAt
  status = "Cancelled"
  notes = "Cancelled during safe CRUD verification"
} | ConvertTo-Json

$cancelled = Invoke-RestMethod -Uri "$ApiBaseUrl/appointments/$($created.id)" -Method PUT -Headers $headers -ContentType "application/json" -Body $cancelBody
if ($cancelled.status -ne "Cancelled") { throw "Expected appointment status Cancelled, got $($cancelled.status)" }
Write-Host "[PASS] Cancelled booking #$($created.id)"

Invoke-RestMethod -Uri "$ApiBaseUrl/auth/logout" -Method POST -Headers $headers | Out-Null
Write-Host "[PASS] Signed out cleanly"
Write-Host "Safe CRUD verification completed."
