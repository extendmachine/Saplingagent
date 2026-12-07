#!/bin/bash
# This entry runs in Termux. The existing Linux launcher runs inside Debian.
set -euo pipefail
project="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd -P)"
source "$project/kernel/localization/installer-messages.sh"

case "${1:-}:${#}:${2:-}" in
  -h:1:|--help:1:) sapling_message android_usage; exit 0 ;;
  install:1:|install:2:--repair|start:1:|configure:1:|doctor:1:) ;;
  *) sapling_message android_usage >&2; exit 2 ;;
esac
action="$1"
if [[ -z "${TERMUX_VERSION:-}" ]] || ! command -v pkg >/dev/null; then
  sapling_message android_termux >&2
  exit 1
fi
case "$(uname -m):$(dpkg --print-architecture)" in
  aarch64:aarch64|arm64:aarch64) ;;
  *) sapling_message android_device >&2; exit 1 ;;
esac

private_home="$(cd "$HOME" && pwd -P)"
if [[ "$project" != "$private_home/"* || "$project" == *:* ]]; then
  sapling_message android_project >&2
  exit 1
fi
if ! command -v proot-distro >/dev/null; then
  if [[ "$action" != install ]]; then sapling_message android_install_first >&2; exit 1; fi
  pkg install -y proot-distro
fi
if ! containers="$(proot-distro list --quiet)"; then
  sapling_message android_proot >&2
  exit 1
fi
distro=saplingagent-debian
if ! grep -Fxq "$distro" <<< "$containers"; then
  if [[ "$action" != install ]]; then sapling_message android_install_first >&2; exit 1; fi
  proot-distro install --name "$distro" debian:bookworm
fi

# Each project gets a stable guest path so runtime ownership cannot collide
# when two different Termux folders are run in the same Debian installation.
project_id="$(printf '%s' "$project" | sha256sum)"
guest_parent="/opt/saplingagent/${project_id%% *}"
guest_project="$guest_parent/${project##*/}"
if [[ "$action" == install ]]; then
  proot-distro login --isolated "$distro" -- /bin/bash -euc '
    mkdir -p "$1"
    if [ ! -s /etc/ssl/certs/ca-certificates.crt ] ||
       ! command -v curl >/dev/null || ! command -v git >/dev/null ||
       ! command -v flock >/dev/null; then
      export DEBIAN_FRONTEND=noninteractive
      apt-get update
      apt-get install -y --no-install-recommends ca-certificates curl git util-linux
    fi
  ' saplingagent-debian-prepare "$guest_project"
fi

# The Linux setup starts a separate configuration process. Keep its PRoot
# session alive after the setup launcher exits, until configuration finishes.
login_options=(--isolated)
case "$action" in install|configure) login_options+=(--no-kill-on-exit) ;; esac
exec proot-distro login "${login_options[@]}" \
  --bind "$project:$guest_project" \
  --env SAPLING_RUNTIME_MODE=portable \
  "$distro" -- /bin/bash "$guest_project/Saplingagent.sh" \
  --platform linux --lang "${SAPLING_LANG:-en}" "$@"
