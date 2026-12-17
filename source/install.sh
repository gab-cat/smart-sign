#!/bin/sh
# Installs Smart Sign from the latest GitHub release, or updates an installed copy.
#   curl -fsSL https://github.com/__REPO__/releases/latest/download/install.sh | sh
set -eu

repo="__REPO__"
app="Smart Sign.app"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

echo "Downloading Smart Sign…"
curl -fsSL "https://github.com/$repo/releases/latest/download/SmartSign.zip" -o "$tmp/SmartSign.zip"
ditto -x -k "$tmp/SmartSign.zip" "$tmp"
codesign --verify --deep --strict "$tmp/$app"

dest="/Applications"
if [ ! -w "$dest" ]; then
  dest="$HOME/Applications"
  mkdir -p "$dest"
fi

# A running copy keeps working until it quits; the next launch is the new version.
rm -rf "$dest/$app"
mv "$tmp/$app" "$dest/$app"
version="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$dest/$app/Contents/Info.plist")"
echo "Installed Smart Sign $version in $dest. It updates itself from now on."
open "$dest/$app"
