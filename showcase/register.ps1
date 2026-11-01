param(
  [string]$BaseUrl = "http://127.0.0.1:14100",
  [string]$EnvironmentFile = (Join-Path $PSScriptRoot ".env"),
  [ValidateSet("Container", "Host")]
  [string]$Network = "Container"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $EnvironmentFile)) {
  throw "Environment file not found: $EnvironmentFile. Run showcase/start.ps1 or showcase/start-dev.ps1 first."
}

$settings = @{}
foreach ($line in Get-Content $EnvironmentFile) {
  if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
    $settings[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'")
  }
}

foreach ($name in @("SHOWCASE_POSTGRES_PASSWORD", "SHOWCASE_MONGODB_USER", "SHOWCASE_MONGODB_PASSWORD", "SHOWCASE_EMAIL", "SHOWCASE_PASSWORD")) {
  if (-not $settings[$name]) { throw "Missing $name in $EnvironmentFile" }
}

if ($Network -eq "Container") {
  $postgresHost = $settings["SHOWCASE_POSTGRES_HOST"]
  $postgresPort = 5432
  $mongoHost = $settings["SHOWCASE_MONGODB_HOST"]
  $mongoPort = 27017
} else {
  $postgresHost = "127.0.0.1"
  $postgresPort = [int]$settings["NAGADB_DEMO_PG_PORT"]
  $mongoHost = "127.0.0.1"
  $mongoPort = [int]$settings["NAGADB_DEMO_MONGO_PORT"]
}

if (-not $postgresHost -or -not $mongoHost) { throw "Missing showcase database host configuration in $EnvironmentFile" }

$authBody = @{ email = $settings["SHOWCASE_EMAIL"]; password = $settings["SHOWCASE_PASSWORD"] } | ConvertTo-Json -Compress
try {
  $session = Invoke-RestMethod -Method Post -Uri "$BaseUrl/v1/auth/login" -ContentType "application/json" -Body $authBody
} catch {
  $signupBody = @{
    name = "NagaDB Showcase"
    slug = "nagadb-showcase"
    adminEmail = $settings["SHOWCASE_EMAIL"]
    adminPassword = $settings["SHOWCASE_PASSWORD"]
  } | ConvertTo-Json -Compress
  Invoke-RestMethod -Method Post -Uri "$BaseUrl/v1/orgs" -ContentType "application/json" -Body $signupBody | Out-Null
  $session = Invoke-RestMethod -Method Post -Uri "$BaseUrl/v1/auth/login" -ContentType "application/json" -Body $authBody
}

$headers = @{ Authorization = "Bearer $($session.token)" }
$servers = @(Invoke-RestMethod -Uri "$BaseUrl/v1/servers" -Headers $headers)

function Ensure-ShowcaseServer {
  param(
    [string]$Engine,
    [string]$Name,
    [string]$HostName,
    [int]$Port,
    [string]$AdminUser,
    [string]$AdminPassword,
    [bool]$IsDefault
  )

  $server = $servers |
    Where-Object { $_.engine -eq $Engine -and $_.host -eq $HostName -and $_.port -eq $Port -and $_.provider -eq "Docker" -and $_.region -eq "local" } |
    Sort-Object -Property databaseCount -Descending |
    Select-Object -First 1

  if ($server) { return $server }

  $serverBody = @{
    name = $Name
    engine = $Engine
    host = $HostName
    port = $Port
    adminUser = $AdminUser
    adminPassword = $AdminPassword
    ssl = "disable"
    isDefault = $IsDefault
    provider = "Docker"
    region = "local"
    size = "4 vCPU · 8 GB"
  } | ConvertTo-Json -Compress
  $created = Invoke-RestMethod -Method Post -Uri "$BaseUrl/v1/servers" -Headers $headers -ContentType "application/json" -Body $serverBody
  $script:servers += $created
  return $created
}

$postgres = Ensure-ShowcaseServer `
  -Engine "postgres" `
  -Name "Local PostgreSQL Showcase" `
  -HostName $postgresHost `
  -Port $postgresPort `
  -AdminUser "postgres" `
  -AdminPassword $settings["SHOWCASE_POSTGRES_PASSWORD"] `
  -IsDefault $true

$mongo = Ensure-ShowcaseServer `
  -Engine "mongodb" `
  -Name "Local MongoDB Showcase" `
  -HostName $mongoHost `
  -Port $mongoPort `
  -AdminUser $settings["SHOWCASE_MONGODB_USER"] `
  -AdminPassword $settings["SHOWCASE_MONGODB_PASSWORD"] `
  -IsDefault $false

$registered = @(Invoke-RestMethod -Uri "$BaseUrl/v1/databases?serverId=$($postgres.id)" -Headers $headers)
foreach ($database in @("commerce", "billing", "analytics", "identity")) {
  if (-not ($registered | Where-Object { $_.database -eq $database -and $_.status -eq "active" })) {
    $adoptBody = @{ serverId = $postgres.id; database = $database } | ConvertTo-Json -Compress
    Invoke-RestMethod -Method Post -Uri "$BaseUrl/v1/databases/adopt" -Headers $headers -ContentType "application/json" -Body $adoptBody | Out-Null
  }
}

$registered = @(Invoke-RestMethod -Uri "$BaseUrl/v1/databases?serverId=$($postgres.id)" -Headers $headers)
if (-not ($registered | Where-Object { $_.key -eq "sandbox" -and $_.status -eq "active" })) {
  $provisionBody = @{ serverId = $postgres.id; key = "sandbox" } | ConvertTo-Json -Compress
  Invoke-RestMethod -Method Post -Uri "$BaseUrl/v1/databases" -Headers $headers -ContentType "application/json" -Body $provisionBody | Out-Null
}

$mongoRegistered = @(Invoke-RestMethod -Uri "$BaseUrl/v1/databases?serverId=$($mongo.id)" -Headers $headers)
if (-not ($mongoRegistered | Where-Object { $_.database -eq "storefront" -and $_.status -eq "active" })) {
  $adoptBody = @{ serverId = $mongo.id; database = "storefront" } | ConvertTo-Json -Compress
  Invoke-RestMethod -Method Post -Uri "$BaseUrl/v1/databases/adopt" -Headers $headers -ContentType "application/json" -Body $adoptBody | Out-Null
}

Write-Host "Registered PostgreSQL and seeded MongoDB with the same demo flow at $BaseUrl" -ForegroundColor Green
Write-Host "PostgreSQL: $postgresHost`:$postgresPort · databases: commerce, billing, analytics, identity, sandbox"
Write-Host "MongoDB: $mongoHost`:$mongoPort · database: storefront · collections: products, customers, orders"
