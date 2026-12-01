#!/usr/bin/env bash
# Build a shareable SleepyCat .dmg for Apple Silicon Macs and collect it in ./release/
#   usage: scripts/package-macos.sh
# CI=true makes Tauri skip the Finder AppleScript styling step, so packaging never asks
# for any Automation / Accessibility permission.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
[[ -f "$HOME/.cargo/env" ]] && source "$HOME/.cargo/env"

VERSION="$(node -p "require('./package.json').version")"
ARCH="aarch64"
DMG_NAME="SleepyCat_${VERSION}_${ARCH}.dmg"
BUNDLE_DIR="src-tauri/target/release/bundle"
OUT_DIR="$ROOT/release"

echo "==> Building SleepyCat ${VERSION} (${ARCH})"
CI=true npx tauri build --bundles app,dmg

APP="$BUNDLE_DIR/macos/SleepyCat.app"
DMG="$BUNDLE_DIR/dmg/$DMG_NAME"
[[ -f "$DMG" ]] || { echo "error: $DMG not found" >&2; exit 1; }

echo "==> Verifying"
codesign --verify --deep --strict "$APP"
hdiutil verify "$DMG" >/dev/null

mkdir -p "$OUT_DIR"
cp -f "$DMG" "$OUT_DIR/"
(cd "$OUT_DIR" && shasum -a 256 "$DMG_NAME" > "$DMG_NAME.sha256")
cp -f "$ROOT/docs/INSTALL_zh-CN.txt" "$OUT_DIR/安装说明.txt"
# MIT requires the original copyright + license text to travel with every copy we hand out.
cp -f "$ROOT/LICENSE" "$OUT_DIR/LICENSE.txt"
cp -f "$ROOT/THIRD_PARTY_NOTICES.md" "$OUT_DIR/THIRD_PARTY_NOTICES.md"

echo
echo "Done. Send these files:"
ls -lh "$OUT_DIR"
