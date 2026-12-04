<#
  Ion IDE 0.12.0 — self-contained Windows x64 verification.

  Run this on your physical Windows x64 laptop from a clone of the
  ion-0.12.0-dev branch. It builds the Windows installer natively (compiling
  the pipe/PTY helper that cannot be cross-compiled from macOS), verifies the
  installed application, runs the headless test battery, and writes a single
  results folder + .zip you can send back for analysis.

  Usage (PowerShell, from the repo root):
      powershell -ExecutionPolicy Bypass -File scripts\windows\verify-ion-windows.ps1

  Optional: test the 0.11.0 -> 0.12.0 installer upgrade by pointing at your
  existing 0.11.0 setup.exe:
      ... verify-ion-windows.ps1 -PreviousInstaller "C:\path\to\Ion-IDE-0.11.0-windows-x64-setup.exe"

  Prerequisites (one-time):
    - Node.js 20+            https://nodejs.org
    - Git
    - NSIS 3 (makensis on PATH)                 https://nsis.sourceforge.io
    - Visual Studio 2022 Build Tools with the "Desktop development with C++"
      workload (provides cl.exe and the Windows SDK) — needed to compile the
      terminal helper. Run this script from a "x64 Native Tools Command Prompt
      for VS 2022" (or a PowerShell launched from it) so cl.exe is on PATH.
#>
[CmdletBinding()]
param(
  [string]$PreviousInstaller = $env:ION_PREVIOUS_WINDOWS_INSTALLER
)

$ErrorActionPreference = 'Continue'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $repo
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$outDir = Join-Path $repo "windows-verification-results\$stamp"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$summary = New-Object System.Collections.Generic.List[string]

function Section($name) { Write-Host "`n==== $name ====" -ForegroundColor Cyan }
function Have($cmd) { return [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }

# Run a command, tee output to a log, record pass/fail in the summary.
function Step($label, $logName, [scriptblock]$body) {
  Section $label
  $log = Join-Path $outDir $logName
  $ok = $true
  try {
    & $body *>&1 | Tee-Object -FilePath $log
    if ($LASTEXITCODE -ne $null -and $LASTEXITCODE -ne 0) { $ok = $false }
  } catch { $ok = $false; $_ | Out-String | Tee-Object -FilePath $log -Append }
  $status = if ($ok) { 'PASS' } else { 'FAIL' }
  $script:summary.Add("[{0}] {1}  (log: {2})" -f $status, $label, $logName)
  Write-Host ("{0}: {1}" -f $status, $label) -ForegroundColor ($(if($ok){'Green'}else{'Red'}))
  return $ok
}

# --- Environment capture ---
Section 'Environment'
$env:ION_SHOW_TEST_WINDOWS = '1'   # the installed-app verification opens real windows
$envFile = Join-Path $outDir 'environment.txt'
"Ion IDE Windows verification"            | Out-File $envFile
"timestamp: $stamp"                        | Out-File $envFile -Append
"repo: $repo"                              | Out-File $envFile -Append
"git HEAD: $(git rev-parse HEAD 2>$null)"  | Out-File $envFile -Append
"OS: $([System.Environment]::OSVersion.VersionString)  arch: $env:PROCESSOR_ARCHITECTURE" | Out-File $envFile -Append
"node: $(if(Have node){ node --version })" | Out-File $envFile -Append
"npm:  $(if(Have npm){ npm --version })"   | Out-File $envFile -Append
"git:  $(if(Have git){ (git --version) })" | Out-File $envFile -Append
"cl.exe present: $(Have cl)"               | Out-File $envFile -Append
"makensis present: $(Have makensis)"       | Out-File $envFile -Append
Get-Content $envFile | Write-Host

$missing = @()
foreach ($p in 'node','npm','git','makensis','cl') { if (-not (Have $p)) { $missing += $p } }
if ($missing.Count -gt 0) {
  Write-Host "Missing prerequisites: $($missing -join ', ')" -ForegroundColor Yellow
  Write-Host "Install them (see the header of this script), open an 'x64 Native Tools Command Prompt for VS 2022', and re-run." -ForegroundColor Yellow
  if ($missing -contains 'cl' -or $missing -contains 'makensis') {
    "ABORTED: missing build prerequisites ($($missing -join ', '))." | Out-File (Join-Path $outDir 'SUMMARY.txt')
    exit 2
  }
}

# --- Steps ---
Step 'Install dependencies (npm ci)' 'npm-ci.log' { npm ci } | Out-Null
Step 'Typecheck' 'typecheck.log' { npm run typecheck } | Out-Null
Step 'Unit suite' 'unit.log' { npm test } | Out-Null
Step 'Production build' 'build.log' { npm run build } | Out-Null
Step 'Build Windows x64 installer (native)' 'package-win.log' { npm run package:win } | Out-Null

# Record the produced installer + checksum.
$setup = Join-Path $repo ("release\Ion-IDE-{0}-windows-x64-setup.exe" -f (node -p "require('./package.json').version"))
if (Test-Path $setup) {
  $hash = (Get-FileHash $setup -Algorithm SHA256).Hash.ToLower()
  $size = (Get-Item $setup).Length
  "installer: $setup`nsha256: $hash`nbytes: $size" | Out-File (Join-Path $outDir 'installer.sha256.txt')
  $summary.Add("INSTALLER $setup`n           sha256 $hash  ($size bytes)")
  Write-Host "Installer SHA-256: $hash" -ForegroundColor Green
} else {
  $summary.Add("[FAIL] installer not produced at $setup")
}

# Installed-app verification (install, registry, shortcut, launch, edit; optional upgrade).
$verifyArgs = @()
if ($PreviousInstaller -and (Test-Path $PreviousInstaller)) {
  $env:ION_PREVIOUS_WINDOWS_INSTALLER = (Resolve-Path $PreviousInstaller).Path
  $summary.Add("UPGRADE baseline: $env:ION_PREVIOUS_WINDOWS_INSTALLER")
}
Step 'Installed-app verification (test:release:win)' 'release-verify.log' { npm run test:release:win } | Out-Null

# Headless desktop smoke + the 0.11.0->0.12.0 upgrade/migration test.
Step 'Desktop smoke (packaged dist)' 'desktop-smoke.log' { npm run test:desktop } | Out-Null
Step 'Upgrade + backup-compat (test:upgrade)' 'upgrade.log' { npm run test:upgrade } | Out-Null

# --- Summary + zip ---
Section 'Summary'
$summaryText = $summary -join "`n"
$summaryText | Out-File (Join-Path $outDir 'SUMMARY.txt')
Write-Host $summaryText
$zip = Join-Path $repo "windows-verification-results\ion-0.12.0-windows-verification-$stamp.zip"
if (Test-Path $zip) { Remove-Item $zip }
Compress-Archive -Path (Join-Path $outDir '*') -DestinationPath $zip
Write-Host "`nResults written to: $outDir" -ForegroundColor Cyan
Write-Host "Send this file back: $zip" -ForegroundColor Cyan
