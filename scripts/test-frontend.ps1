$frontendRoot = Join-Path $PSScriptRoot "..\frontend"
$srcDir = Join-Path $frontendRoot "src"

# Verify distinct entry documents exist and target separate bundles
$indexHtml = Get-Content -Raw -LiteralPath (Join-Path $frontendRoot "index.html")
$adminHtml = Get-Content -Raw -LiteralPath (Join-Path $frontendRoot "admin.html")
$obsHtml = Get-Content -Raw -LiteralPath (Join-Path $frontendRoot "observatory.html")

if ($indexHtml -notmatch '/src/patient/main\.tsx') { throw "index.html must mount the patient entry" }
if ($adminHtml -notmatch '/src/staff/main\.tsx') { throw "admin.html must mount the staff entry" }
if ($obsHtml -notmatch '/src/observatory/main\.tsx') { throw "observatory.html must mount the Observatory entry" }

# Verify core accessibility & security primitives across source modules
$patientFiles = Get-ChildItem -Recurse -File (Join-Path $srcDir "patient"), (Join-Path $srcDir "shared"), (Join-Path $srcDir "styles"), (Join-Path $srcDir "lib") | ForEach-Object { Get-Content -Raw -LiteralPath $_.FullName }
$patientBundle = $patientFiles -join "`n"
$requiredPatient = @('aria-live', 'autocomplete=', 'prefers-reduced-motion', 'role="tablist"', 'type="date"', 'Sign out', 'Idempotency-Key')
$missingPatient = $requiredPatient | Where-Object { $patientBundle -notmatch [regex]::Escape($_) }
if ($missingPatient) { throw "Frontend accessibility smoke check failed: $($missingPatient -join ', ')" }

$staffFiles = Get-ChildItem -Recurse -File (Join-Path $srcDir "staff"), (Join-Path $srcDir "shared") | ForEach-Object { Get-Content -Raw -LiteralPath $_.FullName }
$staffBundle = $staffFiles -join "`n"
if ($staffBundle -notmatch 'Administrator sign in' -or $staffBundle -notmatch 'aria-live') {
  throw "Staff workspace smoke check failed"
}

$nginx = Get-Content -Raw -LiteralPath (Join-Path $frontendRoot "nginx.conf")
if ($nginx -notmatch 'location = /admin\.html' -or $nginx -notmatch 'location \^~ /assets/') {
  throw "Nginx packaging check failed: distinct entries and 404 asset guard required"
}

Write-Output "Frontend static accessibility and packaging smoke check passed"
