$ErrorActionPreference = "Stop"

$showcaseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $showcaseDir
$envPath = Join-Path $showcaseDir ".env"
if (-not (Test-Path $envPath)) { $envPath = Join-Path $showcaseDir ".env.example" }
$composePath = Join-Path $showcaseDir "compose.yml"

Push-Location $repoRoot
try {
  & docker compose --project-name nagadb-showcase --env-file $envPath --file $composePath down
  if ($LASTEXITCODE -ne 0) { throw "Docker Compose failed with exit code $LASTEXITCODE" }
} finally {
  Pop-Location
}
