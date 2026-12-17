#!/bin/bash
# Renders site/assets/og.jpg (the social card) from the hero, already filled in.
# Needs the site served locally: python3 -m http.server 5176 -d site
set -euo pipefail
url="${1:-http://127.0.0.1:5176/?og}"
out="$(cd "$(dirname "$0")/.." && pwd)/site/assets/og.jpg"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu-sandbox \
	--use-angle=swiftshader --enable-unsafe-swiftshader --hide-scrollbars --window-size=1200,630 \
	--force-device-scale-factor=1 --virtual-time-budget=6000 --screenshot="$tmp/og.png" "$url" >/dev/null 2>&1
sips -s format jpeg -s formatOptions 88 "$tmp/og.png" --out "$out" >/dev/null
echo "Wrote $out"
