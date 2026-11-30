<#
.SYNOPSIS
  Install Cortex CLI on Windows.

.DESCRIPTION
  irm https://cortex-ide.app/install.ps1 | iex

  Downloads cortex-windows-x64.exe from the Cortex CLI GitHub release, checks
  its SHA256 against checksums.txt, installs it to %USERPROFILE%\.cortex\cli\bin
  and adds that folder to your user PATH. Windows on ARM runs the x64 build
  through Windows' own emulation. Writes install.json so `cortex uninstall`
  can remove it again (the same file install.sh writes on macOS and Linux).

  Through `irm | iex` parameters cannot be passed, so these environment
  variables work too: CORTEX_VERSION, CORTEX_RELEASES_REPO.

.EXAMPLE
  .\install.ps1 -Version 1.2.0
  .\install.ps1 -Binary .\cortex.exe -NoModifyPath
#>
[CmdletBinding()]
param(
  [string]$Version = $env:CORTEX_VERSION,
  [string]$Binary,
  [switch]$NoModifyPath
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"   # Invoke-WebRequest is very slow with the progress bar on 5.1

# GitHub "owner/repo" that publishes Cortex CLI releases;
# CORTEX_RELEASES_REPO overrides it.
$DEFAULT_REPO = "Cortex-AI-IDE/cortex-ide-cortex-cli"
$Repo = if ($env:CORTEX_RELEASES_REPO) { $env:CORTEX_RELEASES_REPO } else { $DEFAULT_REPO }
$TagPrefix = "cortex@"
$AssetName = "cortex-windows-x64.exe"
$UserDir = Join-Path $env:USERPROFILE ".cortex\cli"
$InstallDir = Join-Path $UserDir "bin"
$BinaryPath = Join-Path $InstallDir "cortex.exe"
$MetadataPath = Join-Path $UserDir "install.json"

function Fail([string]$Message) {
  Write-Host "Error: $Message" -ForegroundColor Red
  exit 1
}

$arch = $env:PROCESSOR_ARCHITECTURE
if ($env:PROCESSOR_ARCHITEW6432) { $arch = $env:PROCESSOR_ARCHITEW6432 }
if ($arch -notin @("AMD64", "ARM64")) { Fail "Unsupported architecture: $arch (Cortex CLI needs 64-bit Windows)." }

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

if ($Binary) {
  if (-not (Test-Path $Binary)) { Fail "Binary not found at $Binary" }
  Copy-Item -Force $Binary $BinaryPath
} else {
  if (-not $Repo) { Fail "No release repository configured. Set CORTEX_RELEASES_REPO=owner/repo, or use -Binary." }
  # Older Windows PowerShell defaults to TLS 1.0, which GitHub refuses.
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  if ($Version) {
    $Version = $Version.TrimStart("v")
    $base = "https://github.com/$Repo/releases/download/$TagPrefix$Version"
  } else {
    $base = "https://github.com/$Repo/releases/latest/download"
  }

  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("cortex-install-" + [Guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  try {
    $exe = Join-Path $tmp $AssetName
    $sums = Join-Path $tmp "checksums.txt"
    Write-Host "Downloading $AssetName..."
    Invoke-WebRequest -UseBasicParsing -Uri "$base/$AssetName" -OutFile $exe
    Invoke-WebRequest -UseBasicParsing -Uri "$base/checksums.txt" -OutFile $sums

    $line = Get-Content $sums | Where-Object { $_ -match "\s\*?$([Regex]::Escape($AssetName))$" } | Select-Object -First 1
    if (-not $line) { Fail "checksums.txt has no entry for $AssetName" }
    $expected = ($line -split "\s+")[0].ToLower()
    $actual = (Get-FileHash $exe -Algorithm SHA256).Hash.ToLower()
    if ($expected -ne $actual) { Fail "Checksum mismatch for $AssetName; not installing." }

    Copy-Item -Force $exe $BinaryPath
  } finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  }
}

$pathCommand = $null
if (-not $NoModifyPath) {
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $parts = @()
  if ($userPath) { $parts = $userPath -split ";" | Where-Object { $_ } }
  if ($parts -notcontains $InstallDir) {
    [Environment]::SetEnvironmentVariable("Path", (($parts + $InstallDir) -join ";"), "User")
    $pathCommand = "user PATH += $InstallDir"
  }
  if (($env:Path -split ";") -notcontains $InstallDir) { $env:Path = "$env:Path;$InstallDir" }
}

$installed = "unknown"
try { $installed = (& $BinaryPath --version 2>$null | Select-Object -First 1).Trim() } catch { }

$metadata = [ordered]@{
  schemaVersion   = 1
  installMethod   = "script"
  version         = $installed
  repo            = $Repo
  binaryPath      = $BinaryPath
  installDir      = $InstallDir
  assetName       = $AssetName
  target          = "windows-x64"
  installedAt     = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  shellConfigPath = $null
  pathCommand     = $pathCommand
}
# .NET's UTF-8 writer adds no byte-order mark (Set-Content -Encoding UTF8 does on 5.1),
# so `cortex uninstall` can parse the file.
[IO.File]::WriteAllText($MetadataPath, ($metadata | ConvertTo-Json))

Write-Host ""
Write-Host "Cortex CLI $installed installed to $BinaryPath" -ForegroundColor Green
Write-Host ""
Write-Host "Open a new terminal, then run:"
Write-Host "  cortex --help"
Write-Host ""
Write-Host "To uninstall later:"
Write-Host "  cortex uninstall"
