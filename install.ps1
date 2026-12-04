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

# "Downloading... 12.3 MB / 126.8 MB (9%)", redrawn in place on a console.
# Redirected output gets only the finished line.
function Show-DownloadProgress([long]$Got, [long]$Total, [switch]$Complete) {
  $mb = "{0:N1} MB" -f ($Got / 1MB)
  $line = if ($Total -gt 0) {
    $percent = [Math]::Min(100, [int](100 * $Got / $Total))
    "Downloading... $mb / {0:N1} MB ($percent%)" -f ($Total / 1MB)
  } else {
    "Downloading... $mb"
  }
  if (-not [Console]::IsOutputRedirected) {
    if ($Complete) { Write-Host "`r$line" } else { Write-Host "`r$line" -NoNewline }
  } elseif ($Complete) {
    Write-Host $line
  }
}

# Invoke-WebRequest's own progress bar makes 5.1 crawl, so it stays off and
# this streams the file and draws a one-line progress instead.
function Save-Download([string]$Uri, [string]$OutFile, [hashtable]$Headers = @{}) {
  $request = [Net.HttpWebRequest]::Create($Uri)
  $request.UserAgent = "cortex-install"
  foreach ($key in $Headers.Keys) { $request.Headers.Add($key, $Headers[$key]) }
  $response = $request.GetResponse()
  try {
    $total = $response.ContentLength
    $source = $response.GetResponseStream()
    $target = [IO.File]::Create($OutFile)
    try {
      $buffer = New-Object byte[] 262144
      $got = 0L
      $lastDraw = [DateTime]::MinValue
      while (($read = $source.Read($buffer, 0, $buffer.Length)) -gt 0) {
        $target.Write($buffer, 0, $read)
        $got += $read
        if (([DateTime]::UtcNow - $lastDraw).TotalMilliseconds -ge 120) {
          Show-DownloadProgress $got $total
          $lastDraw = [DateTime]::UtcNow
        }
      }
    } finally {
      $target.Close()
      $source.Close()
    }
    if ($total -gt 0 -and $got -ne $total) { throw "Download of $Uri stopped at $got of $total bytes." }
    Show-DownloadProgress $got $total -Complete
  } finally {
    $response.Close()
  }
}

# The latest release tag, read from GitHub's HTML redirect instead of the API.
#
# The unauthenticated API allows 60 requests an hour per IP; once that is spent
# it answers 403 and the tag is unavailable, so the install fell back to
# "releases/latest/download" - which can still point at the previous release
# right after a publish, mixing the exe and checksums.txt from two versions.
# /releases/latest redirects to the tag and carries no such limit, so it pins
# the install to one release the way install.sh and `cortex update` do.
function Resolve-LatestTag {
  try {
    $request = [Net.HttpWebRequest]::Create("https://github.com/$Repo/releases/latest")
    $request.AllowAutoRedirect = $false
    $request.UserAgent = "cortex-install"
    $response = $request.GetResponse()
    try {
      $location = $response.Headers["Location"]
    } finally {
      $response.Close()
    }
    if ($location -and ($location -match "/releases/tag/([^/?#]+)")) { return $Matches[1] }
  } catch { }
  return $null
}

$arch = $env:PROCESSOR_ARCHITECTURE
if ($env:PROCESSOR_ARCHITEW6432) { $arch = $env:PROCESSOR_ARCHITEW6432 }
if ($arch -notin @("AMD64", "ARM64")) { Fail "Unsupported architecture: $arch (Cortex CLI needs 64-bit Windows)." }

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

if ($Binary) {
  if (-not (Test-Path $Binary)) { Fail "Binary not found at $Binary" }
  Write-Host "Installing Cortex CLI (local binary)..." -ForegroundColor Cyan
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
    # Rate-limited or unreachable API: the redirect still names the tag.
    if (-not $Version) {
      $tag = Resolve-LatestTag
      if ($tag) {
        $Version = if ($tag.StartsWith($TagPrefix)) { $tag.Substring($TagPrefix.Length) } else { $tag.TrimStart("v") }
        Write-Host "GitHub API rate limit reached; resolved the version from the release redirect." -ForegroundColor DarkGray
      }
    }
  }
  $base = if ($Version) { "https://github.com/$Repo/releases/download/$TagPrefix$Version" } else { "https://github.com/$Repo/releases/latest/download" }
  $label = if ($Version) { "Cortex CLI $Version" } else { "Cortex CLI" }
  Write-Host "Installing $label..." -ForegroundColor Cyan

  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("cortex-install-" + [Guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  try {
    $exe = Join-Path $tmp $AssetName
    $sums = Join-Path $tmp "checksums.txt"
    # Counted download first (it needs the version number); GitHub directly
    # if cortex-ide.app is unreachable. checksums.txt always comes from GitHub.
    $counted = $false
    if ($Version -and $DownloadBase -and $DownloadBase -ne "off" -and $Repo -eq $DEFAULT_REPO) {
      try {
        Save-Download "$DownloadBase/$AssetName`?v=$Version&via=install" $exe $CountedHeaders
        $counted = $true
      } catch {
        $counted = $false
        if (-not [Console]::IsOutputRedirected) { Write-Host "" }
        Write-Host "cortex-ide.app did not answer; downloading from GitHub instead."
      }
    }
    if (-not $counted) { Save-Download "$base/$AssetName" $exe }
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
Write-Host "Cortex CLI $installed installed." -ForegroundColor Green
Write-Host "Location: $BinaryPath" -ForegroundColor DarkGray
if ($pathCommand) { Write-Host "Added $InstallDir to your user PATH" -ForegroundColor DarkGray }
Write-Host ""
# A PATH change only reaches terminals opened after it.
if ($pathCommand) { Write-Host "Open a new terminal, then run:" } else { Write-Host "Get started:" }
Write-Host "  cortex             Start Cortex"
Write-Host "  cortex --help      See all commands"
Write-Host "  cortex uninstall   Remove Cortex"
