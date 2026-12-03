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

  The binary is fetched through cortex-ide.app, which counts the download by
  OS and version (no personal data) and redirects to the same GitHub file.
  Set CORTEX_DOWNLOAD_BASE=off to download straight from GitHub, and
  CORTEX_CI=1 to mark a test download the server does not count.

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
$DownloadBase = if ($null -ne $env:CORTEX_DOWNLOAD_BASE) { $env:CORTEX_DOWNLOAD_BASE } else { "https://cortex-ide.app/cli/download" }
# CORTEX_CI=1 marks our own test downloads so the server does not count them.
$CountedHeaders = if ($env:CORTEX_CI -eq "1") { @{ "X-Cortex-CI" = "1" } } else { @{} }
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

  # Both files come from one tagged release. "latest/download" can still point
  # at the previous release right after a publish, so the exe and checksums.txt
  # came from different versions and the check failed.
  if ($Version) {
    $Version = $Version.TrimStart("v")
  } else {
    try {
      $latest = Invoke-RestMethod -UseBasicParsing -Uri "https://api.github.com/repos/$Repo/releases/latest"
      $Version = ([string]$latest.tag_name).Substring($TagPrefix.Length)
    } catch {
      $Version = $null
    }
  }
  $base = if ($Version) { "https://github.com/$Repo/releases/download/$TagPrefix$Version" } else { "https://github.com/$Repo/releases/latest/download" }

  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("cortex-install-" + [Guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  try {
    $exe = Join-Path $tmp $AssetName
    $sums = Join-Path $tmp "checksums.txt"
    Write-Host "Downloading $AssetName..."
    # Counted download first (it needs the version number); GitHub directly
    # if cortex-ide.app is unreachable. checksums.txt always comes from GitHub.
    $counted = $false
    if ($Version -and $DownloadBase -and $DownloadBase -ne "off" -and $Repo -eq $DEFAULT_REPO) {
      try {
        Invoke-WebRequest -UseBasicParsing -Headers $CountedHeaders -Uri "$DownloadBase/$AssetName`?v=$Version&via=install" -OutFile $exe
        $counted = $true
      } catch {
        $counted = $false
      }
    }
    if (-not $counted) { Invoke-WebRequest -UseBasicParsing -Uri "$base/$AssetName" -OutFile $exe }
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
