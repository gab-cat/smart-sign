#!/bin/bash
# Builds a universal "Smart Sign.app" next to this folder. Needs the Xcode command line tools and Node.js.
#
#   VERSION=1.2.0          version shown in About and compared by the updater (default 0.0.0)
#   BUILD=42               build number (default 0)
#   UPDATE_REPO=owner/name turns on updates from that repo's GitHub releases,
#                          checked with the key in update-public-key.txt
#   RELEASE=1              leaves out the self-test hooks
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
app="$here/../Smart Sign.app"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"

# The interface is a React app in web/; it builds into one page.
web="$here/../web"
[ -d "$web/node_modules" ] || npm --prefix "$web" ci --no-audit --no-fund
npm --prefix "$web" run build
python3 "$here/build.py" "$app/Contents/Resources/Sign.html"
# Inter is embedded in Sign.html; its licence travels with it.
cp "$here/fonts/OFL-Inter.txt" "$app/Contents/Resources/OFL-Inter.txt"

plist="$app/Contents/Info.plist"
cp "$here/Info.plist" "$plist"
plutil -replace CFBundleShortVersionString -string "${VERSION:-0.0.0}" "$plist"
plutil -replace CFBundleVersion -string "${BUILD:-0}" "$plist"
if [ -n "${UPDATE_REPO:-}" ]; then
  key="$(tr -d '[:space:]' < "${UPDATE_PUBLIC_KEY_FILE:-$here/update-public-key.txt}")"
  plutil -replace SignUpdateRepo -string "$UPDATE_REPO" "$plist"
  plutil -replace SignUpdatePublicKey -string "$key" "$plist"
fi

flags=(-O -swift-version 5 -Xlinker -weak_framework -Xlinker FoundationModels)
[ "${RELEASE:-}" = 1 ] || flags+=(-D SIGN_DEV)
for arch in arm64 x86_64; do
  xcrun swiftc "${flags[@]}" -target "$arch-apple-macos12.3" -o "$tmp/SmartSign-$arch" "$here/main.swift" "$here/pdftools.swift"
done
lipo -create -output "$app/Contents/MacOS/SmartSign" "$tmp/SmartSign-arm64" "$tmp/SmartSign-x86_64"

# App icon
xcrun swiftc -O -o "$tmp/icon" "$here/icon.swift"
"$tmp/icon" "$tmp/icon.png"
mkdir "$tmp/AppIcon.iconset"
for s in 16 32 128 256 512; do
  sips -z $s $s "$tmp/icon.png" --out "$tmp/AppIcon.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) "$tmp/icon.png" --out "$tmp/AppIcon.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$tmp/AppIcon.iconset" -o "$app/Contents/Resources/AppIcon.icns"

codesign --force --sign - "$app"
echo "Built Smart Sign ${VERSION:-0.0.0} ($(du -sh "$app" | cut -f1))"
