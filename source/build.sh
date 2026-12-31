#!/bin/bash
# Builds a universal "Smart Sign.app" next to this folder. Needs the Xcode command line tools and Bun (or Node.js).
#
#   VERSION=1.2.0          version shown in About and compared by the updater (default 0.0.0)
#   BUILD=42               build number (default 0)
#   UPDATE_REPO=owner/name turns on updates from that repo's GitHub releases,
#                          checked with the key in update-public-key.txt
#   RELEASE=1              leaves out the self-test hooks
#   SWIFT_CACHE=dir        where compiled binaries are kept and reused while their sources, flags,
#                          targets and compiler are unchanged. Default ~/Library/Caches/smart-sign-build,
#                          shared by every checkout; set it to nothing to always compile
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
app="$here/../Smart Sign.app"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"

# The interface is a React app in web/; it builds into one page.
web="$here/../web"
source "$here/web.sh"
build_web "$web"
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

flags=(-O -swift-version 5)
[ "${RELEASE:-}" = 1 ] || flags+=(-D SIGN_DEV)
archs=(arm64 x86_64)
minos=12.3

# A fingerprint of everything that goes into a compiled file, to reuse it from SWIFT_CACHE.
cache="${SWIFT_CACHE-$HOME/Library/Caches/smart-sign-build}"
swift_version="$(xcrun swiftc --version 2>&1)"
# fingerprint <settings> <file>...
fingerprint() { local settings="$1"; shift; { cat "$@"; echo "$settings"; echo "$swift_version"; } | shasum -a 256 | cut -c1-16; }
# take <name> <file>: copies a cached build out at once, so another build can't remove it meanwhile
take() {
  [ -n "$cache" ] && cp "$cache/$1" "$2" 2>/dev/null || return 1
  touch "$cache/$1" 2>/dev/null || true
}
# keep <file> <name>: stores a fresh build. It appears all at once (a rename), and the eight most
# recently used of each kind stay, so dev, release and other checkouts don't push each other out.
keep() {
  [ -n "$cache" ] || return 0
  mkdir -p "$cache"
  cp "$1" "$cache/.$2.$$"
  mv -f "$cache/.$2.$$" "$cache/$2"
  { ls -t "$cache/${2%%-*}-"* | tail -n +9 | while IFS= read -r old; do rm -f "$old"; done; } 2>/dev/null || true
}

app_key="app-$(fingerprint "${flags[*]} ${archs[*]} macos$minos" "$here/main.swift" "$here/pdftools.swift" "$here/pages.swift")"
icon_key="icon-$(fingerprint icon "$here/icon.swift")"
have_app=
have_icon=
take "$app_key" "$tmp/SmartSign" && have_app=1
take "$icon_key" "$tmp/AppIcon.icns" && have_icon=1
pids=()
# The halves of the universal app and the icon tool compile at the same time.
if [ -z "$have_app" ]; then
  for arch in "${archs[@]}"; do
    xcrun swiftc "${flags[@]}" -target "$arch-apple-macos$minos" -o "$tmp/SmartSign-$arch" "$here/main.swift" "$here/pdftools.swift" "$here/pages.swift" &
    pids+=($!)
  done
fi
if [ -z "$have_icon" ]; then
  xcrun swiftc -O -o "$tmp/icon" "$here/icon.swift" &
  pids+=($!)
fi
for p in "${pids[@]+"${pids[@]}"}"; do wait "$p"; done

if [ -n "$have_app" ]; then
  echo "Reused the compiled app ($app_key)"
else
  lipo -create -output "$tmp/SmartSign" "${archs[@]/#/$tmp/SmartSign-}"
  keep "$tmp/SmartSign" "$app_key"
fi
cp "$tmp/SmartSign" "$app/Contents/MacOS/SmartSign"

# App icon
if [ -n "$have_icon" ]; then
  cp "$tmp/AppIcon.icns" "$app/Contents/Resources/AppIcon.icns"
else
  "$tmp/icon" "$tmp/icon.png"
  mkdir "$tmp/AppIcon.iconset"
  for s in 16 32 128 256 512; do
    sips -z $s $s "$tmp/icon.png" --out "$tmp/AppIcon.iconset/icon_${s}x${s}.png" >/dev/null
    sips -z $((s * 2)) $((s * 2)) "$tmp/icon.png" --out "$tmp/AppIcon.iconset/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$tmp/AppIcon.iconset" -o "$app/Contents/Resources/AppIcon.icns"
  keep "$app/Contents/Resources/AppIcon.icns" "$icon_key"
fi

codesign --force --sign - "$app"
echo "Built Smart Sign ${VERSION:-0.0.0} ($(du -sh "$app" | cut -f1))"
