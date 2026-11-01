$ErrorActionPreference = "Stop"

$showcaseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $showcaseDir
$envPath = Join-Path $showcaseDir ".env"
$envExamplePath = Join-Path $showcaseDir ".env.example"
$composePath = Join-Path $showcaseDir "compose.yml"

if (-not (Test-Path $envPath)) {
  Copy-Item $envExamplePath $envPath
  Write-Host "Created showcase/.env from showcase/.env.example. Demo credentials are local-only; edit them before sharing your machine."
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

$settings = @{}
foreach ($line in Get-Content $envPath) {
  if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
    $settings[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'")
  }
}

foreach ($name in @("NAGADB_DEMO_APP_PORT", "SHOWCASE_POSTGRES_PASSWORD", "SHOWCASE_MONGODB_USER", "SHOWCASE_MONGODB_PASSWORD", "SHOWCASE_EMAIL", "SHOWCASE_PASSWORD", "SHOWCASE_POSTGRES_HOST", "SHOWCASE_MONGODB_HOST")) {
  if (-not $settings[$name]) { throw "Missing $name in showcase/.env" }
}

$composeArgs = @("compose", "--project-name", "nagadb-showcase", "--env-file", $envPath, "--file", $composePath)
Push-Location $repoRoot
try {
  & docker @composeArgs up -d --build
  if ($LASTEXITCODE -ne 0) { throw "Docker Compose failed with exit code $LASTEXITCODE" }
} finally {
  Pop-Location
}

$baseUrl = "http://127.0.0.1:$($settings['NAGADB_DEMO_APP_PORT'])"
$ready = $false
for ($attempt = 0; $attempt -lt 90; $attempt++) {
  try {
    $health = Invoke-RestMethod -Uri "$baseUrl/v1/health" -TimeoutSec 3
    if ($health.ok) { $ready = $true; break }
  } catch {
    Start-Sleep -Seconds 2
  }
}
if (-not $ready) { throw "NagaDB did not become healthy at $baseUrl. Inspect with: docker compose --project-name nagadb-showcase --env-file showcase/.env --file showcase/compose.yml logs app" }

& (Join-Path $showcaseDir "register.ps1") -BaseUrl $baseUrl -EnvironmentFile $envPath -Network Container

Write-Host ""
Write-Host "NagaDB showcase is ready: $baseUrl" -ForegroundColor Green
Write-Host "Login: $($settings['SHOWCASE_EMAIL'])"
Write-Host "Password: $($settings['SHOWCASE_PASSWORD'])"
Write-Host "Demo PostgreSQL: 127.0.0.1:$($settings['NAGADB_DEMO_PG_PORT'])"
Write-Host "Demo MongoDB: 127.0.0.1:$($settings['NAGADB_DEMO_MONGO_PORT'])"
Write-Host "Open the Overview dashboard for PostgreSQL, or Databases → storefront for the MongoDB document explorer."
