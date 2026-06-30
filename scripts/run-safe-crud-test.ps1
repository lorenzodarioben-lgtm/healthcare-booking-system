# Safe CRUD test for the healthcare booking project.
# This script creates one temporary appointment, updates it, deletes only that temporary appointment,
# and confirms the original three appointment records remain.
# It does not delete John Smith, Sarah Lee, or Michael Brown.

$ErrorActionPreference = "Stop"
$Created = $null

Write-Host "Safe CRUD test starting."
Write-Host "This will create, update, and delete only a temporary Olivia Martin appointment."
Write-Host ""

try {
  Write-Host "Creating temporary appointment..."
  $CreateBody = @{
    patientName = "Olivia Martin"
    specialist = "General Practitioner"
    date = "2026-04-18 11:30 AM"
    status = "Booked"
    notes = "Follow-up consultation"
  } | ConvertTo-Json

  $Created = Invoke-RestMethod -Uri http://localhost:30007/appointments -Method POST -ContentType "application/json" -Body $CreateBody
  $Created | ConvertTo-Json -Depth 5

  Write-Host ""
  Write-Host "Updating temporary appointment..."
  $UpdateBody = @{
    patientName = "Olivia Martin"
    specialist = "General Practitioner"
    date = "2026-04-18 11:30 AM"
    status = "Completed"
    notes = "Marked completed during API test"
  } | ConvertTo-Json

  Invoke-RestMethod -Uri "http://localhost:30007/appointments/$($Created.id)" -Method PUT -ContentType "application/json" -Body $UpdateBody | ConvertTo-Json -Depth 5

  Write-Host ""
  Write-Host "Deleting temporary appointment id $($Created.id)..."
  Invoke-RestMethod -Uri "http://localhost:30007/appointments/$($Created.id)" -Method DELETE | ConvertTo-Json -Depth 5

  Write-Host ""
  Write-Host "Final appointment list:"
  Invoke-RestMethod http://localhost:30007/appointments | ConvertTo-Json -Depth 5

  Write-Host ""
  Write-Host "Final PostgreSQL check:"
  kubectl exec postgres-0 -- psql -U user -d healthcare -c "SELECT * FROM appointments ORDER BY id;"

  Write-Host ""
  Write-Host "Safe CRUD test completed. Confirm the original three appointments remain."
} catch {
  Write-Warning "Safe CRUD test failed: $($_.Exception.Message)"

  if ($Created -and $Created.id) {
    Write-Warning "Attempting cleanup of temporary appointment id $($Created.id)."
    try {
      Invoke-RestMethod -Uri "http://localhost:30007/appointments/$($Created.id)" -Method DELETE | ConvertTo-Json -Depth 5
    } catch {
      Write-Warning "Cleanup failed: $($_.Exception.Message)"
    }
  }

  throw
}
