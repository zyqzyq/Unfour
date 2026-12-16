#!/usr/bin/env bash
set -euo pipefail

# Extraction makes the runner the owner, so test -x alone would accept 0770.
cd "${1:?expected extracted AppDir}"
for path in AppRun AppRun.wrapped usr/bin/unfour usr/bin/unfour-mcp; do
  if [[ ! -f "$path" ]]; then
    echo "Missing AppImage executable: $path" >&2
    exit 1
  fi
  mode="$(stat -Lc '%a' "$path")"
  if (( (8#$mode & 0555) != 0555 )); then
    echo "AppImage $path has mode $mode. All users need read and execute permissions." >&2
    exit 1
  fi
  echo "AppImage $path mode $mode"
done
