#!/bin/bash
# Packs "../Smart Sign.app" (built by build.sh with UPDATE_REPO set) into ../dist:
#   SmartSign.zip  what the updater and install.sh download
#   SmartSign.dmg  drag-to-Applications installer
#   latest.json    the update feed: version, download link and Ed25519 signature of SmartSign.zip
#   install.sh     one-line installer
#
#   SIGN_UPDATE_PRIVATE_KEY  required; base64 key from `tools/update-key.swift new`
#   TAG=v1.2.0               release tag the download link points at (default v<version>)
#   DOWNLOAD_BASE=URL        override the download folder (for local testing)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
app="$here/../Smart Sign.app"
dist="$here/../dist"
plist="$app/Contents/Info.plist"
: "${SIGN_UPDATE_PRIVATE_KEY:?Set SIGN_UPDATE_PRIVATE_KEY to the update signing key}"

read_plist() { /usr/libexec/PlistBuddy -c "Print :$1" "$plist"; }
version="$(read_plist CFBundleShortVersionString)"
repo="$(read_plist SignUpdateRepo)"
public_key="$(read_plist SignUpdatePublicKey)"
tag="${TAG:-v$version}"
base="${DOWNLOAD_BASE:-https://github.com/$repo/releases/download/$tag}"

rm -rf "$dist"
mkdir -p "$dist"

ditto -c -k --keepParent "$app" "$dist/SmartSign.zip"
signature="$(xcrun swift "$here/tools/update-key.swift" sign "$dist/SmartSign.zip")"
# Refuse to publish an update the app itself would reject.
xcrun swift "$here/tools/update-key.swift" verify "$dist/SmartSign.zip" "$signature" "$public_key"

python3 - "$dist/latest.json" "$version" "$base/SmartSign.zip" "$signature" <<'PY'
import json, sys
path, version, url, signature = sys.argv[1:]
with open(path, "w") as f:
    json.dump({"version": version, "url": url, "signature": signature}, f, indent=2)
    f.write("\n")
PY

sed "s|__REPO__|$repo|g" "$here/install.sh" > "$dist/install.sh"
chmod +x "$dist/install.sh"

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
ditto "$app" "$stage/Smart Sign.app"
ln -s /Applications "$stage/Applications"
for attempt in 1 2 3; do
  hdiutil create -quiet -volname "Smart Sign" -srcfolder "$stage" -format UDZO -ov "$dist/SmartSign.dmg" && break
  [ "$attempt" = 3 ] && exit 1
  sleep 5
done

echo "Packaged Smart Sign $version:"
ls -lh "$dist" | tail -n +2
