#!/usr/bin/env bash
set -euo pipefail

REPO="${ASTROLABE_REPO:-mauvesce/astrolabe}"
APP_NAME="Astrolabe"
NO_LAUNCH="${ASTROLABE_NO_LAUNCH:-0}"
INSTALL_DEB=0
TAG=""

for arg in "$@"; do
  case "$arg" in
    --deb)       INSTALL_DEB=1 ;;
    --no-launch) NO_LAUNCH=1 ;;
    -h|--help)
      cat <<EOF
Install or update ${APP_NAME} (macOS & Linux)

Usage:
  curl -fsSL https://raw.githubusercontent.com/${REPO}/main/scripts/install.sh | bash
  curl -fsSL https://raw.githubusercontent.com/${REPO}/main/scripts/install.sh | bash -s -- v0.1.8

Options:
  [TAG]        Install a specific release tag (e.g. v0.1.8). Defaults to latest.
  --deb        (Linux) Download and install the .deb package via apt/dpkg instead of AppImage.
  --no-launch  Do not launch ${APP_NAME} automatically after installing.
EOF
      exit 0
      ;;
    *)
      if [ -z "$TAG" ]; then
        TAG="$arg"
      fi
      ;;
  esac
done

OS="$(uname -s)"
ARCH="$(uname -m)"

fetch_release_json() {
  if [ -n "$TAG" ]; then
    curl -fsSL "https://api.github.com/repos/${REPO}/releases/tags/${TAG}"
  else
    curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest"
  fi
}

echo "Fetching release metadata for ${REPO}..."
RELEASE_JSON="$(fetch_release_json)"

if [ -z "$TAG" ]; then
  TAG="$(printf '%s\n' "$RELEASE_JSON" | grep -m1 '"tag_name":' | sed -E 's/.*"tag_name": *"([^"]+)".*/\1/')"
fi

if [ -z "$TAG" ]; then
  echo "Error: Could not determine release tag. Pass it manually, e.g.: bash install.sh v0.1.8" >&2
  exit 1
fi

VERSION="${TAG#v}"
TMP_DIR="$(mktemp -d)"
MOUNT_POINT=""

cleanup() {
  if [ -n "$MOUNT_POINT" ] && [ -d "$MOUNT_POINT" ]; then
    hdiutil detach "$MOUNT_POINT" -quiet 2>/dev/null || hdiutil detach "$MOUNT_POINT" -force -quiet 2>/dev/null || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

find_asset_url() {
  local pattern="$1"
  printf '%s\n' "$RELEASE_JSON" \
    | grep '"browser_download_url":' \
    | sed -E 's/.*"browser_download_url": *"([^"]+)".*/\1/' \
    | grep -Ei "$pattern" \
    | head -n1 || true
}

install_macos() {
  local dmg_arch
  case "$ARCH" in
    arm64|aarch64) dmg_arch="aarch64" ;;
    x86_64)        dmg_arch="x64" ;;
    *)
      echo "Error: Unsupported macOS architecture: $ARCH" >&2
      exit 1
      ;;
  esac

  local download_url
  download_url="$(find_asset_url "_${dmg_arch}\.dmg$")"
  if [ -z "$download_url" ]; then
    download_url="$(find_asset_url "\.dmg$")"
  fi
  if [ -z "$download_url" ]; then
    download_url="https://github.com/${REPO}/releases/download/${TAG}/${APP_NAME}_${VERSION}_${dmg_arch}.dmg"
  fi

  local dmg_name
  dmg_name="$(basename "$download_url")"
  local tmp_dmg="${TMP_DIR}/${dmg_name}"
  MOUNT_POINT="${TMP_DIR}/mount"
  mkdir -p "$MOUNT_POINT"

  echo "Downloading ${dmg_name} (${TAG})..."
  curl -fL --progress-bar "$download_url" -o "$tmp_dmg"

  # Strip Gatekeeper quarantine attribute from the downloaded DMG
  xattr -dr com.apple.quarantine "$tmp_dmg" 2>/dev/null || true

  echo "Mounting ${dmg_name}..."
  hdiutil attach "$tmp_dmg" -mountpoint "$MOUNT_POINT" -nobrowse -quiet

  # Gracefully quit running Astrolabe instance if updating
  if pgrep -x "$APP_NAME" >/dev/null 2>&1; then
    echo "Stopping running ${APP_NAME}..."
    osascript -e "tell application \"${APP_NAME}\" to quit" >/dev/null 2>&1 || true
    sleep 1
    pkill -x "$APP_NAME" 2>/dev/null || true
    pkill -x "astrolabe-server" 2>/dev/null || true
  fi

  local dest_app="/Applications/${APP_NAME}.app"
  echo "Installing ${APP_NAME}.app to /Applications..."
  if [ -w "/Applications" ]; then
    rm -rf "$dest_app"
    cp -R "${MOUNT_POINT}/${APP_NAME}.app" "/Applications/"
  else
    sudo rm -rf "$dest_app"
    sudo cp -R "${MOUNT_POINT}/${APP_NAME}.app" "/Applications/"
  fi

  echo "Updating permissions, removing quarantine, and ad-hoc signing..."
  xattr -cr "$dest_app" 2>/dev/null || true
  chmod +x "${dest_app}/Contents/MacOS/"* 2>/dev/null || true
  if command -v codesign >/dev/null 2>&1; then
    codesign --force --deep --sign - "$dest_app"
  fi

  echo "${APP_NAME} ${TAG} installed to ${dest_app}."
  if [ "$NO_LAUNCH" != "1" ]; then
    echo "Launching ${APP_NAME}..."
    open "$dest_app"
  fi
}

install_linux() {
  local pkg_arch
  case "$ARCH" in
    x86_64|amd64)  pkg_arch="amd64" ;;
    aarch64|arm64) pkg_arch="arm64" ;;
    *)
      echo "Error: Unsupported Linux architecture: $ARCH" >&2
      exit 1
      ;;
  esac

  if [ "$INSTALL_DEB" = "1" ]; then
    local deb_url
    deb_url="$(find_asset_url "_${pkg_arch}\.deb$")"
    if [ -z "$deb_url" ]; then
      deb_url="$(find_asset_url "\.deb$")"
    fi
    if [ -z "$deb_url" ]; then
      echo "Error: Could not find a .deb release asset for ${TAG} (${pkg_arch})." >&2
      exit 1
    fi

    local deb_file="${TMP_DIR}/$(basename "$deb_url")"
    echo "Downloading $(basename "$deb_url") (${TAG})..."
    curl -fL --progress-bar "$deb_url" -o "$deb_file"

    echo "Installing .deb package..."
    if command -v apt-get >/dev/null 2>&1; then
      sudo apt-get install -y "$deb_file"
    else
      sudo dpkg -i "$deb_file"
    fi
    echo "${APP_NAME} ${TAG} installed."
    return
  fi

  local appimage_url
  appimage_url="$(find_asset_url "_${pkg_arch}\.AppImage$")"
  if [ -z "$appimage_url" ]; then
    appimage_url="$(find_asset_url "\.AppImage$")"
  fi
  if [ -z "$appimage_url" ]; then
    echo "Error: Could not find an AppImage release asset for ${TAG} (${pkg_arch})." >&2
    exit 1
  fi

  local install_dir="${HOME}/.local/bin"
  local desktop_dir="${HOME}/.local/share/applications"
  local target_bin="${install_dir}/astrolabe"
  mkdir -p "$install_dir" "$desktop_dir"

  echo "Downloading $(basename "$appimage_url") (${TAG})..."
  curl -fL --progress-bar "$appimage_url" -o "${TMP_DIR}/astrolabe.AppImage"
  chmod +x "${TMP_DIR}/astrolabe.AppImage"
  mv -f "${TMP_DIR}/astrolabe.AppImage" "$target_bin"

  cat > "${desktop_dir}/astrolabe.desktop" <<EOF
[Desktop Entry]
Name=${APP_NAME}
Exec=${target_bin} %U
Type=Application
Categories=Development;Utility;
Terminal=false
EOF

  echo "${APP_NAME} ${TAG} installed to ${target_bin}."
  case ":${PATH}:" in
    *":${install_dir}:"*) ;;
    *)
      echo "Note: Add ${install_dir} to your PATH to launch with 'astrolabe'."
      ;;
  esac
}

case "$OS" in
  Darwin) install_macos ;;
  Linux)  install_linux ;;
  *)
    echo "Error: Unsupported OS '${OS}'. On Windows, run scripts/install.ps1 in PowerShell." >&2
    exit 1
    ;;
esac
