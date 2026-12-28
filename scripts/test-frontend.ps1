$ErrorActionPreference = 'Stop'
$frontend = Join-Path $PSScriptRoot '../frontend'
if (-not (Test-Path (Join-Path $frontend 'index.html'))) {
    $config = Get-Content -Raw -LiteralPath (Join-Path $frontend 'nginx.conf')
    if (Get-ChildItem -LiteralPath $frontend -Filter '*.html' -Recurse) {
        throw 'Found a partial frontend without an index page'
    }
    if ($config -notmatch 'location = / \{ default_type text/plain; return 200' -or
        $config -notmatch 'location / \{ return 404;' -or
        $config -notmatch 'location /api/ \{ proxy_pass http://appointment-service:3000/;') {
        throw 'Expected only a plain health response and an API proxy'
    }
    Write-Output 'API gateway configuration checked. No UI is present for accessibility testing.'
    return
}

$page = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot "..\frontend\index.html")
$required = @('aria-live', 'autocomplete=', 'prefers-reduced-motion', 'role="tablist"', 'type="date"', 'sign out', 'escapeHtml')
$missing = $required | Where-Object { $page -notmatch [regex]::Escape($_) }
if ($missing) { throw "Frontend accessibility smoke check failed: $($missing -join ', ')" }
$admin = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot "..\frontend\admin.html")
if ($admin -notmatch 'Administrator sign in' -or $admin -notmatch 'aria-live') { throw "Admin workspace smoke check failed" }
Write-Output "Frontend static accessibility smoke check passed"
