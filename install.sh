#!/usr/bin/env bash
set -euo pipefail

APP="cortex"
# GitHub "owner/repo" that publishes Cortex CLI releases;
# CORTEX_RELEASES_REPO overrides it.
DEFAULT_REPO="Cortex-AI-IDE/cortex-ide-cortex-cli"
REPO="${CORTEX_RELEASES_REPO:-$DEFAULT_REPO}"
RELEASES_API="https://api.github.com/repos/${REPO}/releases"
TAG_PREFIX="cortex@"
# The binary is fetched through cortex-ide.app, which counts the download by
# OS and version (no personal data) and redirects to the same GitHub file.
# CORTEX_DOWNLOAD_BASE=off turns it off; it is only used with the default repository.
DOWNLOAD_BASE="${CORTEX_DOWNLOAD_BASE-https://cortex-ide.app/cli/download}"
USER_DIR="${HOME}/.cortex/cli"
INSTALL_DIR="${USER_DIR}/bin"
METADATA_PATH="${USER_DIR}/install.json"
PATH_MARKER="# cortex"

requested_version=""
binary_path=""
no_modify_path=false
written_config_file=""
written_path_command=""
path_note=""
active_version=""
download_pid=""
download_size_hint=""

usage() {
  cat <<'EOF'
Install Cortex CLI from GitHub Releases.

Usage:
  CORTEX_RELEASES_REPO=owner/repo bash install.sh
  CORTEX_RELEASES_REPO=owner/repo bash install.sh --version 1.1.4
  bash install.sh --binary /path/to/cortex

Options:
  -v, --version <version>  Install a specific version
  -b, --binary <path>      Install from a local binary instead of downloading
      --no-modify-path     Do not edit shell config files
  -h, --help               Show this help text

Downloads go through cortex-ide.app, which counts them by OS and version
(no personal data). CORTEX_DOWNLOAD_BASE=off downloads straight from GitHub.
CORTEX_CI=1 marks a test download, which the server does not count.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    -v|--version)
      if [[ -z "${2:-}" ]]; then
        echo "Error: --version requires a version argument" >&2
        exit 1
      fi
      requested_version="$2"
      shift 2
      ;;
    -b|--binary)
      if [[ -z "${2:-}" ]]; then
        echo "Error: --binary requires a path argument" >&2
        exit 1
      fi
      binary_path="$2"
      shift 2
      ;;
    --no-modify-path)
      no_modify_path=true
      shift
      ;;
    *)
      echo "Warning: Unknown option '$1'" >&2
      shift
      ;;
  esac
done

# --- output -----------------------------------------------------------------
# Colour and the live progress line only on a terminal that can take them, so
# piping the installer into a log stays readable and deterministic.

if [[ -t 1 ]] && [[ -z "${NO_COLOR:-}" ]] && [[ "${TERM:-}" != "dumb" ]]; then
  C_RESET=$'\033[0m'
  C_DIM=$'\033[2m'
  C_GREEN=$'\033[32m'
  C_RED=$'\033[31m'
  C_BOLD=$'\033[1m'
  is_tty=true
else
  C_RESET=""
  C_DIM=""
  C_GREEN=""
  C_RED=""
  C_BOLD=""
  is_tty=false
fi

step() { printf '%s\n' "$*"; }
note() { printf '%s%s%s\n' "$C_DIM" "$*" "$C_RESET"; }
ok() { printf '%s%s%s\n' "$C_GREEN" "$*" "$C_RESET"; }
die() {
  printf '%sError: %s%s\n' "$C_RED" "$*" "$C_RESET" >&2
  exit 1
}

# Bytes as "12.3" (MB, one decimal). awk keeps this off bash's float limits.
megabytes() {
  awk -v bytes="${1:-0}" 'BEGIN { printf "%.1f", bytes / 1048576 }'
}

# "Downloading... 12.3 MB / 68.4 MB (18%)", redrawn in place on a terminal.
# Without a terminal only the finished line is printed, once.
show_progress() {
  local got="${1:-0}" total="${2:-0}" complete="${3:-}" line percent
  if [[ "$total" -gt 0 ]]; then
    percent=$((100 * got / total))
    [[ "$percent" -gt 100 ]] && percent=100
    line="Downloading... $(megabytes "$got") MB / $(megabytes "$total") MB (${percent}%)"
  else
    line="Downloading... $(megabytes "$got") MB"
  fi
  if [[ "$is_tty" == true ]]; then
    if [[ -n "$complete" ]]; then
      printf '\r%s\n' "$line"
    else
      printf '\r%s' "$line"
    fi
  elif [[ -n "$complete" ]]; then
    printf '%s\n' "$line"
  fi
  return 0
}

# Size of a URL in bytes, or 0 when the server does not report one.
remote_size() {
  curl -fsIL --max-time 30 "$1" 2>/dev/null \
    | awk 'tolower($1) == "content-length:" { gsub(/\r/, ""); size = $2 }
           END { print (size ? size : 0) }'
}

cleanup_download() {
  if [[ -n "$download_pid" ]]; then
    kill "$download_pid" 2>/dev/null || true
    download_pid=""
  fi
}

trap 'cleanup_download; exit 130' INT TERM

# download <url> <file> [extra curl args...]
# Draws the progress line while curl runs, and returns curl's exit status so a
# caller can fall back to another URL the way it always has.
download() {
  local url="$1" out="$2"
  shift 2

  local total got=0 status=0 err
  total="${download_size_hint:-$(remote_size "$url")}"
  err=$(mktemp "${TMPDIR:-/tmp}/cortex-curl.XXXXXX")
  : >"$out"

  if [[ "$is_tty" == true ]]; then
    curl -fL "$@" "$url" -o "$out" 2>"$err" &
    download_pid=$!
    while kill -0 "$download_pid" 2>/dev/null; do
      got=$(wc -c <"$out" 2>/dev/null || echo 0)
      show_progress "$got" "$total"
      sleep 0.12
    done
    wait "$download_pid" || status=$?
    download_pid=""
    # Leftover text from a failed transfer would corrupt the finished line.
    if [[ "$status" -ne 0 ]]; then printf '\n'; fi
  else
    curl -fL "$@" "$url" -o "$out" 2>"$err" || status=$?
  fi

  if [[ "$status" -eq 0 ]]; then
    got=$(wc -c <"$out" 2>/dev/null || echo 0)
    show_progress "$got" "$total" complete
  else
    # curl's own error text, minus the progress chatter.
    grep -v '^curl: (' "$err" >&2 2>/dev/null || true
  fi
  rm -f "$err"
  return "$status"
}

mkdir -p "$INSTALL_DIR"
chmod 700 "$USER_DIR" "$INSTALL_DIR"

resolve_target() {
  local raw_os arch
  raw_os=$(uname -s)
  case "$raw_os" in
    Darwin*) OS="darwin" ;;
    Linux*)  OS="linux" ;;
    MINGW*|MSYS*|CYGWIN*) OS="windows" ;;
    *)
      echo "Unsupported OS: ${raw_os}" >&2
      exit 1
      ;;
  esac

  arch=$(uname -m)
  case "$arch" in
    arm64|aarch64) ARCH="arm64" ;;
    x86_64|amd64)  ARCH="x64" ;;
    *)
      echo "Unsupported architecture: ${arch}" >&2
      exit 1
      ;;
  esac

  # Windows on ARM runs the x64 build through Windows' own emulation.
  if [[ "$OS" == "windows" ]]; then ARCH="x64"; fi

  case "${OS}-${ARCH}" in
    darwin-arm64|darwin-x64|linux-x64|linux-arm64|windows-x64) ;;
    *)
      echo "Unsupported platform: ${OS}-${ARCH}" >&2
      exit 1
      ;;
  esac

  TARGET="${OS}-${ARCH}"
  if [[ "$TARGET" == windows-* ]]; then
    ASSET_NAME="cortex-${TARGET}.exe"
    BINARY_NAME="cortex.exe"
  else
    ASSET_NAME="cortex-${TARGET}"
    BINARY_NAME="cortex"
  fi
}

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

json_or_null() {
  if [[ -n "${1:-}" ]]; then
    printf '"%s"' "$(json_escape "$1")"
  else
    printf 'null'
  fi
}

write_metadata() {
  local version="$1"
  cat > "$METADATA_PATH" <<METAEOF
{
  "schemaVersion": 1,
  "installMethod": "script",
  "version": "$(json_escape "$version")",
  "repo": "$(json_escape "$REPO")",
  "binaryPath": "$(json_escape "${INSTALL_DIR}/${BINARY_NAME}")",
  "installDir": "$(json_escape "$INSTALL_DIR")",
  "assetName": "$(json_escape "$ASSET_NAME")",
  "target": "$(json_escape "$TARGET")",
  "installedAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")",
  "shellConfigPath": $(json_or_null "$written_config_file"),
  "pathCommand": $(json_or_null "$written_path_command")
}
METAEOF
  chmod 600 "$METADATA_PATH"
}

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{ print $1 }'
    return
  fi
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{ print $1 }'
    return
  fi
  if command -v openssl >/dev/null 2>&1; then
    openssl dgst -sha256 "$1" | awk '{ print $NF }'
    return
  fi
  echo "No SHA-256 tool found (expected sha256sum, shasum, or openssl)." >&2
  exit 1
}

verify_checksum() {
  local binary_file="$1" checksum_file="$2"
  local expected actual
  expected=$(awk -v asset="$ASSET_NAME" '$2 == asset || $2 == "*"asset { print $1 }' "$checksum_file")
  if [[ -z "$expected" ]]; then
    echo "Missing checksum for ${ASSET_NAME}" >&2
    exit 1
  fi
  actual=$(sha256_file "$binary_file")
  if [[ "$actual" != "$expected" ]]; then
    echo "Checksum mismatch for ${ASSET_NAME}" >&2
    exit 1
  fi
}

add_to_path() {
  local config_file="$1" command="$2"
  if grep -Fxq "$command" "$config_file" 2>/dev/null; then
    written_config_file="$config_file"
    written_path_command="$command"
    return
  fi
  printf '\n%s\n%s\n' "$PATH_MARKER" "$command" >> "$config_file"
  written_config_file="$config_file"
  written_path_command="$command"
  path_note="Added ${INSTALL_DIR} to your PATH via ${config_file}"
}

maybe_update_path() {
  if [[ "$no_modify_path" == true ]]; then return; fi
  if [[ ":$PATH:" == *":$INSTALL_DIR:"* ]]; then return; fi

  local current_shell config_files config_file path_command
  local xdg_config_home="${XDG_CONFIG_HOME:-$HOME/.config}"
  current_shell=$(basename "${SHELL:-bash}")

  case "$current_shell" in
    fish)
      config_files="$xdg_config_home/fish/config.fish"
      path_command="fish_add_path $INSTALL_DIR"
      ;;
    zsh)
      config_files="${ZDOTDIR:-$HOME}/.zshrc ${ZDOTDIR:-$HOME}/.zshenv"
      path_command="export PATH=$INSTALL_DIR:\$PATH"
      ;;
    *)
      config_files="$HOME/.bashrc $HOME/.bash_profile $HOME/.profile"
      path_command="export PATH=$INSTALL_DIR:\$PATH"
      ;;
  esac

  config_file=""
  for file in $config_files; do
    if [[ -f "$file" ]]; then
      config_file="$file"
      break
    fi
  done

  if [[ -z "$config_file" ]]; then
    note "Add this to your shell config manually:"
    note "  export PATH=$INSTALL_DIR:\$PATH"
    return
  fi

  add_to_path "$config_file" "$path_command"
}

warn_if_prerelease() {
  local version="$1"
  case "$version" in
    *-rc*|*-alpha*|*-beta*|*-pre*)
      cat >&2 <<EOF

Warning: Installing pre-release version ${version}.
Pre-releases may be unstable. For the latest stable release, re-run with:
  CORTEX_RELEASES_REPO=${REPO} bash install.sh --version STABLE_VERSION

See https://github.com/${REPO}/releases for available versions.

EOF
      ;;
  esac
}

# Sets active_version and RELEASE_BASE_URL. The caller prints the "Fetching
# latest stable version..." line before this runs, so the order on screen is
# fetch, then install, then each download.
resolve_release_version() {
  if [[ -z "$REPO" ]]; then
    die "No release repository configured. Set CORTEX_RELEASES_REPO=owner/repo, or use --binary."
  fi
  if [[ -n "$requested_version" ]]; then
    active_version="${requested_version}"
    RELEASE_BASE_URL="https://github.com/${REPO}/releases/download/${TAG_PREFIX}${active_version}"
    return
  fi

  local tag
  # No -f here: on a 403 (rate limit) curl -f exits 22, and under
  # `set -euo pipefail` that would abort the script before the fallback below
  # could run. Without -f the 403 body is simply not JSON, so the tag comes
  # back empty and we fall through to the redirect.
  tag=$(curl -sSL "${RELEASES_API}/latest" \
    | sed -n 's/.*"tag_name":[[:space:]]*"\([^"]*\)".*/\1/p' \
    | head -n 1) || true
  # The unauthenticated API allows 60 requests an hour per IP; once that is
  # spent it answers 403 and the tag comes back empty. /releases/latest
  # redirects to the tag and carries no such limit, so it is the fallback.
  if [[ -z "$tag" ]]; then
    tag=$(curl -sSLI -o /dev/null -w '%{url_effective}' \
      "https://github.com/${REPO}/releases/latest" 2>/dev/null \
      | sed -n 's#.*/releases/tag/##p') || true
    [[ -n "$tag" ]] && note "GitHub API rate limit reached; resolved the version from the release redirect."
  fi
  active_version="${tag#"$TAG_PREFIX"}"
  if [[ -z "$active_version" ]]; then
    die "Failed to resolve the latest Cortex CLI release version."
  fi
  # Pin to the tag: right after a publish "latest/download" can still serve the
  # previous release, which made the binary and checksums.txt disagree.
  RELEASE_BASE_URL="https://github.com/${REPO}/releases/download/${TAG_PREFIX}${active_version}"
  warn_if_prerelease "$active_version"
}

# The counted download. CORTEX_CI=1 marks our own test downloads so the server
# does not count them (curl cannot be told that any other way).
download_counted() {
  local url="$1" out="$2"
  if [[ "${CORTEX_CI:-}" == "1" ]]; then
    download "$url" "$out" -H "X-Cortex-CI: 1"
  else
    download "$url" "$out"
  fi
}

install_downloaded_release() {
  local tmp_dir binary_file checksum_file
  tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/cortex-install.XXXXXX")
  # Expanded now: the local name is out of scope by the time the trap fires.
  trap "rm -rf '$tmp_dir'" EXIT

  binary_file="${tmp_dir}/${ASSET_NAME}"
  checksum_file="${tmp_dir}/checksums.txt"

  # cortex-ide.app answers HEAD with 405, so the counted URL never gave a size
  # and the progress line had no percentage. GitHub serves the same file.
  download_size_hint=$(remote_size "${RELEASE_BASE_URL}/${ASSET_NAME}") || download_size_hint=""
  [[ "${download_size_hint:-0}" -gt 0 ]] || download_size_hint=""

  # Counted download first; GitHub directly if cortex-ide.app is unreachable.
  # checksums.txt always comes from GitHub, so the check below covers both.
  if [[ -z "$DOWNLOAD_BASE" || "$DOWNLOAD_BASE" == "off" || "$REPO" != "$DEFAULT_REPO" ]]; then
    download "${RELEASE_BASE_URL}/${ASSET_NAME}" "$binary_file" ||
      die "Failed to download ${ASSET_NAME}."
  elif ! download_counted "${DOWNLOAD_BASE}/${ASSET_NAME}?v=${active_version}&via=install" "$binary_file"; then
    note "cortex-ide.app did not answer; downloading from GitHub instead."
    download "${RELEASE_BASE_URL}/${ASSET_NAME}" "$binary_file" ||
      die "Failed to download ${ASSET_NAME}."
  fi
  download_size_hint=""
  download "${RELEASE_BASE_URL}/checksums.txt" "$checksum_file" ||
    die "Failed to download checksums.txt."
  verify_checksum "$binary_file" "$checksum_file"

  cp "$binary_file" "${INSTALL_DIR}/${BINARY_NAME}"
  # if, not &&: a false test as the function's last command made set -e exit on Windows.
  if [[ "$TARGET" != windows-* ]]; then chmod 755 "${INSTALL_DIR}/${BINARY_NAME}"; fi
}

install_local_binary() {
  if [[ ! -f "$binary_path" ]]; then
    die "Binary not found at ${binary_path}"
  fi
  cp "$binary_path" "${INSTALL_DIR}/${BINARY_NAME}"
  # if, not &&: a false test as the function's last command made set -e exit on Windows.
  if [[ "$TARGET" != windows-* ]]; then chmod 755 "${INSTALL_DIR}/${BINARY_NAME}"; fi
}

resolve_installed_version() {
  INSTALLED_VERSION=$("${INSTALL_DIR}/${BINARY_NAME}" --version 2>/dev/null | tr -d '\r') || true
  : "${INSTALLED_VERSION:=unknown}"
  if [[ "$INSTALLED_VERSION" == "unknown" && -n "$active_version" ]]; then
    INSTALLED_VERSION="$active_version"
  fi
}

resolve_target

if [[ -n "$binary_path" ]]; then
  step "Installing Cortex CLI (local binary)..."
  install_local_binary
else
  if [[ -z "$requested_version" ]]; then
    step "Fetching latest stable version..."
  fi
  resolve_release_version
  step "Installing Cortex CLI ${active_version} (${TARGET})..."
  install_downloaded_release
fi

maybe_update_path
resolve_installed_version
write_metadata "$INSTALLED_VERSION"

printf '\n'
ok "Cortex CLI ${INSTALLED_VERSION} installed."
note "Location: ${INSTALL_DIR}/${BINARY_NAME}"
if [[ -n "$path_note" ]]; then note "$path_note"; fi
printf '\n'
# A PATH change only reaches shells started after it.
if [[ -n "$path_note" ]]; then step "Open a new terminal, then run:"; else step "Get started:"; fi
step "  cortex             Start Cortex"
step "  cortex --help      See all commands"
step "  cortex uninstall   Remove Cortex"
