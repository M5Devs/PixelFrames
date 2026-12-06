#!/usr/bin/env bash
# Install LibreSprite into tools/libresprite for headless pixel-art rendering.
#
# The AppImage is extracted rather than mounted: FUSE is often unavailable in
# CI containers, and `--appimage-extract` needs no privileges.
#
#   ./bridges/install-libresprite.sh            # latest pinned release
#   LIBRESPRITE_VERSION=v1.2 ./bridges/install-libresprite.sh
set -euo pipefail

VERSION="${LIBRESPRITE_VERSION:-v1.3}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$REPO_ROOT/tools/libresprite"
URL="https://github.com/LibreSprite/LibreSprite/releases/download/${VERSION}/libresprite-${VERSION}-linux-x86_64.AppImage"

if [ -x "$DEST/AppRun" ]; then
  echo "libresprite: already installed at $DEST"
  "$DEST/AppRun" --version 2>/dev/null || true
  exit 0
fi

echo "libresprite: downloading $URL"
mkdir -p "$REPO_ROOT/tools"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

curl -fsSL -o "$TMP/libresprite.AppImage" "$URL"
chmod +x "$TMP/libresprite.AppImage"

echo "libresprite: extracting"
(cd "$TMP" && ./libresprite.AppImage --appimage-extract >/dev/null)
mv "$TMP/squashfs-root" "$DEST"

echo "libresprite: installed at $DEST"
echo "libresprite: version check (needs xvfb-run for headless hosts)"
if command -v xvfb-run >/dev/null 2>&1; then
  xvfb-run -a "$DEST/AppRun" --version
else
  "$DEST/AppRun" --version || echo "  (no display; install xvfb to run headless)"
fi
