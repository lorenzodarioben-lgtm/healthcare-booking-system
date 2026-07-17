$page = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot "..\frontend\index.html")
$required = @('aria-live', 'autocomplete=', 'prefers-reduced-motion', 'role="tablist"', 'type="date"', 'sign out')
$missing = $required | Where-Object { $page -notmatch [regex]::Escape($_) }
if ($missing) { throw "Frontend accessibility smoke check failed: $($missing -join ', ')" }
Write-Output "Frontend static accessibility smoke check passed"
