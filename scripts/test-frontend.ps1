$page = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot "..\frontend\index.html")
$required = @('aria-live', 'autocomplete=', 'prefers-reduced-motion', 'role="tablist"', 'type="date"', 'sign out', 'escapeHtml')
$missing = $required | Where-Object { $page -notmatch [regex]::Escape($_) }
if ($missing) { throw "Frontend accessibility smoke check failed: $($missing -join ', ')" }
$admin = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot "..\frontend\admin.html")
if ($admin -notmatch 'Administrator sign in' -or $admin -notmatch 'aria-live') { throw "Admin workspace smoke check failed" }
Write-Output "Frontend static accessibility smoke check passed"
