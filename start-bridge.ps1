param(
  [string]$Model = 'deepseek-v4-pro',
  [string]$ListenHost = '127.0.0.1',
  [int]$Port = 8788,
  [string]$LocalApiKey = 'my-bridge-key',
  [switch]$MockMode
)

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Find-NodeExe {
  $candidates = @(
    (Join-Path $PSScriptRoot 'runtime\node.exe'),
    (Join-Path $PSScriptRoot 'node.exe'),
    'C:\Program Files\nodejs\node.exe',
    'C:\Program Files (x86)\nodejs\node.exe'
  )

  foreach ($candidate in $candidates) {
    if (Test-Path -LiteralPath $candidate) { return $candidate }
  }

  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { return $cmd.Source }

  throw 'Node.js was not found. Please keep runtime\node.exe in this folder, or install Node.js 18+.'
}

$nodeExe = Find-NodeExe

# Kill existing process on the port
$existing = Get-NetTCPConnection -LocalPort $Port -LocalAddress $ListenHost -ErrorAction SilentlyContinue
if ($existing) {
  $procIds = $existing | Select-Object -ExpandProperty OwningProcess -Unique
  foreach ($procId in $procIds) {
    if ($procId -and $procId -ne 0) {
      Write-Host "Killing existing process on port $Port (PID: $procId)" -ForegroundColor Yellow
      Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
    }
  }
  Start-Sleep -Seconds 1
}

$env:HOST = $ListenHost
$env:PORT = [string]$Port
$env:LOCAL_API_KEY = $LocalApiKey
$env:MOCK_MODE = if ($MockMode) { '1' } else { '0' }

Write-Host "Bridge starting on http://$ListenHost`:$Port" -ForegroundColor Green
Write-Host "Node: $nodeExe" -ForegroundColor Cyan
Write-Host "Base URL for cc switch/Codex: http://$ListenHost`:$Port/v1" -ForegroundColor Cyan
Write-Host "Local API key for cc switch/Codex: $LocalApiKey" -ForegroundColor Cyan
Write-Host "Mock mode: $($MockMode.IsPresent)" -ForegroundColor Yellow
Write-Host "Keep this window open while using." -ForegroundColor Yellow
Write-Host "Admin page: http://$ListenHost`:$Port/" -ForegroundColor Cyan

& $nodeExe .\server.mjs
