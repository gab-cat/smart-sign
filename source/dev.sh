#!/bin/bash
# Builds a dev copy of Smart Sign for tests, and prints its path. The test hooks (SIGN_DEV) are on, it runs on
# this Mac's processor only, and it has its own bundle id, so it shares no settings with the installed app.
#
#   source/dev.sh [out-dir]    default .cache/dev, which git ignores
#
# The page and the program are each built only when something that goes into them changed. Types aren't
# checked here: run `bun run typecheck` in web/ for that. build.sh makes the app people get.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
web="$here/../web"
out="${1:-$here/../.cache/dev}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
app="$out/Dev.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
[ -d "$web/node_modules" ] || (cd "$web" && bun install --frozen-lockfile) >&2

# One line that changes when any of these files does.
sum() { find -L "$@" -type f -print0 | sort -z | xargs -0 shasum -a 256 | shasum -a 256; }
# Was <name> last built from this same line, and is the file it makes still there?
fresh() { [ -f "$3" ] && [ "$(cat "$out/$1.key" 2>/dev/null)" = "$2" ]; }

swift_files=("$here/main.swift" "$here/pdftools.swift" "$here/pages.swift")
page_key="$(cd "$web" && sum src public index.html package.json bun.lock vite.config.ts tsconfig.app.json "$here/build.py" "$here/fonts")"
app_key="$(sum "${swift_files[@]}" "$here/Info.plist") $(xcrun swiftc --version 2>&1 | head -1)"
changed=""

if ! fresh page "$page_key" "$app/Contents/Resources/Sign.html"; then
  # Kept quiet unless it fails.
  (cd "$web" && bun --bun run vite build) > "$out/page.log" 2>&1 || { cat "$out/page.log" >&2; exit 1; }
  python3 "$here/build.py" "$app/Contents/Resources/Sign.html" >&2
  echo "$page_key" > "$out/page.key"
  changed=1
fi

if ! fresh app "$app_key" "$app/Contents/MacOS/SmartSign"; then
  cp "$here/Info.plist" "$app/Contents/Info.plist"
  plutil -replace CFBundleIdentifier -string "io.github.gab-cat.smart-sign.dev" "$app/Contents/Info.plist"
  plutil -replace CFBundleShortVersionString -string "0.0.0-dev" "$app/Contents/Info.plist"
  # Not optimized: it compiles in under half the time, and the page does the heavy work.
  xcrun swiftc -Onone -swift-version 5 -D SIGN_DEV -target "$(uname -m)-apple-macos12.3" \
    -o "$app/Contents/MacOS/SmartSign" "${swift_files[@]}" >&2
  echo "$app_key" > "$out/app.key"
  changed=1
fi

[ -z "$changed" ] || codesign --force --sign - "$app" 2>/dev/null
echo "$app"
