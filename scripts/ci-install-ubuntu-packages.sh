#!/usr/bin/env bash
set -euo pipefail

# All CI system dependencies come from Ubuntu. A hosted runner's unrelated
# third-party feed can fail during update even when every required index works.
sources=/etc/apt/sources.list.d/ubuntu.sources
if [[ ! -s "$sources" ]]; then
  sources=/etc/apt/sources.list
fi
test -s "$sources"
options=(
  -o "Dir::Etc::sourcelist=$sources"
  -o 'Dir::Etc::sourceparts=-'
  -o 'Acquire::Retries=3'
)
sudo apt-get "${options[@]}" -o 'APT::Update::Error-Mode=any' update
sudo apt-get "${options[@]}" install -y "$@"
