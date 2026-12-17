#!/bin/bash
# Builds the app's page into site/app/Sign.html, for the live demo on the website.
# Preview the site afterwards with: python3 -m http.server 5176 -d site
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
web="$here/../web"
site="$here/../site"
[ -d "$web/node_modules" ] || npm --prefix "$web" ci --no-audit --no-fund
npm --prefix "$web" run build
mkdir -p "$site/app"
python3 "$here/build.py" "$site/app/Sign.html"
cp "$here/fonts/OFL-Inter.txt" "$site/app/OFL-Inter.txt"
echo "Wrote site/app/Sign.html"
