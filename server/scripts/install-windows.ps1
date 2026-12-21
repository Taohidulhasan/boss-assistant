# Installs Boss Assistant on a Windows PC in the office and starts it automatically at boot.
# Run in PowerShell as Administrator from the boss-assistant folder:
#   powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $PSScriptRoot
Set-Location $here

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Installing Node.js 22 LTS..."
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
}
$v = (node -v).TrimStart("v").Split(".")
if ([int]$v[0] -lt 22) { throw "Node.js 22 or newer is needed (found $(node -v))." }

Write-Host "Installing app packages..."
npm ci --omit=dev

if (-not (Test-Path ".env")) { Copy-Item ".env.example" ".env"; Write-Host "Created .env - open it in Notepad and fill in PUBLIC_URL." }

Write-Host "Creating a start-up task so the assistant runs whenever this PC is on..."
$nodeExe = (Get-Command node).Source
$action  = New-ScheduledTaskAction -Execute $nodeExe -Argument "--no-warnings src\server.js" -WorkingDirectory $here
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName "BossAssistant" -Action $action -Trigger $trigger -Settings $settings -User "SYSTEM" -RunLevel Highest -Force | Out-Null
Start-ScheduledTask -TaskName "BossAssistant"
Start-Sleep -Seconds 5
try { Invoke-WebRequest http://localhost:3000/api/session -UseBasicParsing | Out-Null; Write-Host "The assistant is running." } catch { Write-Warning "It did not start. Run: node --no-warnings src\server.js  to see the error." }
Write-Host "Done. Open http://localhost:3000 on this PC to finish setup."
