# Checks that need neither a browser nor the stack: types, unit tests, a production build,
# and what is inside it. Run npm ci in frontend first.
$ErrorActionPreference = 'Stop'
node (Join-Path $PSScriptRoot 'phase2/verify.mjs') --offline
if ($LASTEXITCODE -ne 0) { throw 'The website checks failed' }
