#!/usr/bin/env bash
# Build a shareable SleepyCat .dmg for Apple Silicon Macs and collect it in ./release/
#   usage: scripts/package-macos.sh
#
# Signing: if a fixed SleepyCat certificate exists in $SLEEPYCAT_SIGNING_DIR (default
# ~/.sleepycat-signing, created once with `scripts/macos-codesign.sh create-cert <dir>`), the app is
# re-signed with it so macOS keeps Accessibility / Input Monitoring grants across updates.
# Without it the build stays ad hoc signed and users must re-grant after every update.
# Nothing here touches the macOS Keychain or asks for any permission (CI=true also skips Tauri's
# Finder AppleScript step).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
[[ -f "$HOME/.cargo/env" ]] && source "$HOME/.cargo/env"

VERSION="$(node -p "require('./package.json').version")"
ARCH="aarch64"
DMG_NAME="SleepyCat_${VERSION}_${ARCH}.dmg"
BUNDLE_DIR="src-tauri/target/release/bundle"
OUT_DIR="$ROOT/release"
SIGN_DIR="${SLEEPYCAT_SIGNING_DIR:-$HOME/.sleepycat-signing}"

echo "==> Building SleepyCat ${VERSION} (${ARCH})"
CI=true npx tauri build --bundles app

APP="$BUNDLE_DIR/macos/SleepyCat.app"
[[ -d "$APP" ]] || { echo "error: $APP not found" >&2; exit 1; }

if [[ -f "$SIGN_DIR/sleepycat-signing.p12.base64" && -f "$SIGN_DIR/sleepycat-signing.password" ]]; then
  echo "==> Signing with the fixed SleepyCat certificate ($SIGN_DIR)"
  MACOS_SIGNING_CERT_P12_BASE64="$(cat "$SIGN_DIR/sleepycat-signing.p12.base64")" \
  MACOS_SIGNING_CERT_PASSWORD="$(cat "$SIGN_DIR/sleepycat-signing.password")" \
  SLEEPYCAT_RCODESIGN_CACHE="$SIGN_DIR/bin" \
    bash "$ROOT/scripts/macos-codesign.sh" sign "$APP"
else
  echo "warning: no signing certificate in $SIGN_DIR; keeping the ad hoc signature." >&2
  echo "         Users will have to grant permissions again after every update." >&2
fi

# rcodesign writes the signed bundle under a private (umask 077) temp dir; restore normal app
# permissions so every account on the target Mac can launch it (modes are not part of the signature).
chmod -R u+rwX,go+rX,go-w "$APP"

echo "==> Building DMG"
DMG="$BUNDLE_DIR/dmg/$DMG_NAME"
mkdir -p "$(dirname "$DMG")"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
ditto "$APP" "$STAGE/SleepyCat.app"
ln -s /Applications "$STAGE/Applications"
rm -f "$DMG"
hdiutil create -volname "SleepyCat" -srcfolder "$STAGE" -ov -format UDZO "$DMG" >/dev/null

echo "==> Verifying"
codesign --verify --deep --strict "$APP"
hdiutil verify "$DMG" >/dev/null
codesign -dv "$APP" 2>&1 | grep -E "^(Identifier|Authority|CodeDirectory)" || true
echo "Designated requirement: $(codesign -d -r- "$APP" 2>&1 | sed -n 's/^designated => //p')"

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
