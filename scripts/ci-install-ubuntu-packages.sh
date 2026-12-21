#!/usr/bin/env bash
set -euo pipefail

# All CI system dependencies come from Ubuntu. A hosted runner's unrelated
# third-party feed can fail during update even when every required index works.
sources=/etc/apt/sources.list.d/ubuntu.sources
if [[ ! -s "$sources" ]]; then
  sources=/etc/apt/sources.list
fi
test -s "$sources"

if [[ ${1:-} == --playwright ]]; then
  # Playwright runs its own apt-get update and install through sudo. Scope the
  # same settings to this step on the disposable runner, even on failure.
  config=$(sudo mktemp /etc/apt/apt.conf.d/99unfour-XXXXXXXX)
  trap 'sudo rm -f -- "$config"' EXIT
  sudo tee "$config" >/dev/null <<EOF
Dir::Etc::sourcelist "$sources";
Dir::Etc::sourceparts "-";
Acquire::Retries "3";
APT::Update::Error-Mode "any";
EOF
  pnpm exec playwright install-deps chromium
  exit 0
fi

options=(
  -o "Dir::Etc::sourcelist=$sources"
  -o 'Dir::Etc::sourceparts=-'
  -o 'Acquire::Retries=3'
)
sudo apt-get "${options[@]}" -o 'APT::Update::Error-Mode=any' update
sudo apt-get "${options[@]}" install -y "$@"
