$ErrorActionPreference = "Stop"

$showcaseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $showcaseDir
$envPath = Join-Path $showcaseDir ".env"
$envExamplePath = Join-Path $showcaseDir ".env.example"
$composePath = Join-Path $showcaseDir "compose.yml"

if (-not (Test-Path $envPath)) {
  Copy-Item $envExamplePath $envPath
  Write-Host "Created showcase/.env from showcase/.env.example. These credentials are local-only."
} else {
  $present = @{}
  foreach ($line in Get-Content $envPath) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=') { $present[$matches[1]] = $true }
  }
  $missing = @(
    Get-Content $envExamplePath | Where-Object {
      $_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=' -and -not $present.ContainsKey($matches[1])
    }
  )
  if ($missing.Count) { Add-Content -Path $envPath -Value $missing }
}

$composeArgs = @("compose", "--project-name", "nagadb-showcase", "--env-file", $envPath, "--file", $composePath)
Push-Location $repoRoot
try {
  & docker @composeArgs up -d --wait postgres mongodb
  if ($LASTEXITCODE -ne 0) { throw "Docker Compose failed with exit code $LASTEXITCODE" }
} finally {
  Pop-Location
}

$healthUrl = "http://127.0.0.1:4100/v1/health"
$apiReady = $false
try {
  $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 3
  $apiReady = [bool]$health.ok
} catch {
  $apiReady = $false
}

Write-Host ""
Write-Host "The shared, seeded PostgreSQL and MongoDB containers are ready."
Write-Host "Run pnpm dev for the local API and web app."
if ($apiReady) {
  & (Join-Path $showcaseDir "register.ps1") -BaseUrl "http://127.0.0.1:4100" -EnvironmentFile $envPath -Network Host
} else {
  Write-Host "After the API is healthy, run: .\showcase\register.ps1 -BaseUrl http://127.0.0.1:4100 -Network Host"
}
Write-Host "Local UI: http://127.0.0.1:4101"
