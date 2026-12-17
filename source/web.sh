#!/bin/bash
# Builds web/ into web/dist. Sourced by build.sh and build-site.sh.
# Uses Bun when it's installed (CI always has it), otherwise npm.
build_web() {
  local web="$1"
  if command -v bun >/dev/null 2>&1; then
    [ -d "$web/node_modules" ] || (cd "$web" && bun install --frozen-lockfile)
    (cd "$web" && bun --bun run build)
  else
    [ -d "$web/node_modules" ] || npm --prefix "$web" install --no-audit --no-fund
    npm --prefix "$web" run build
  fi
}
