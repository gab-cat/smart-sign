#!/bin/bash
# Smart Sign's brand files. The sources are source/icon.swift (the mark) and web/src/assets/brand
# (tokens.css and sky.js); the website gets copies. See site/assets/README.md.
#
#   source/brand.sh sync     copy tokens.css, sky.js and the planet pictures to site/assets/brand
#   source/brand.sh check    fail if the website's copies differ from the sources
#   source/brand.sh icons    redraw the website's icons and both copies of nib.svg from icon.swift
#   source/brand.sh og       redraw site/assets/og.jpg (serves the site on port 5176 while it runs)
#   source/brand.sh all      all of the above, in that order
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
src="$root/web/src/assets/brand"
dst="$root/site/assets/brand"
files=(tokens.css sky.js nib.svg planets/blue.webp planets/ember.webp planets/pearl.webp)
planets="$root/web/src/assets/planets"

sync() {
  mkdir -p "$dst/planets"
  cp "$src/tokens.css" "$src/sky.js" "$dst/"
  cp "$planets/"*.webp "$dst/planets/"
  echo "Copied tokens.css, sky.js and the planets to site/assets/brand"
}
check() {
  local bad=0
  for f in "${files[@]}"; do
    local from="$src/$f"
    [[ $f == planets/* ]] && from="$planets/${f#planets/}"
    cmp -s "$from" "$dst/$f" || { echo "site/assets/brand/$f differs from its source"; bad=1; }
  done
  [ $bad = 0 ] && echo "The website's brand files match the sources"
  return $bad
}
icons() { xcrun swift "$root/source/icon.swift" --exports "$root"; }
og() {
  python3 -m http.server 5176 -d "$root/site" >/dev/null 2>&1 &
  local pid=$!
  trap 'kill $pid 2>/dev/null' RETURN
  sleep 1
  "$root/source/build-og.sh"
}

case "${1:-}" in
  sync) sync ;;
  check) check ;;
  icons) icons ;;
  og) og ;;
  all) icons && sync && check && og ;;
  *) sed -n 2,10p "$0"; exit 1 ;;
esac
