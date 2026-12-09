#!/bin/bash
set -euo pipefail
project="$1"
# "prepare" (used only while building the APK) installs Grok Build and the
# project's locked dependencies at the same in-PRoot path, then exits, so a
# fresh install starts without downloading them.
mode="${2:-start}"

install_grok() (
  set -e
  version=1.0.106
  destination="$HOME/.grok/bin"
  if [[ -x "$destination/grok" ]]; then exit 0; fi
  umask 077
  mkdir -p "$destination"
  staged="$(mktemp "$destination/.grok-download.XXXXXX")"
  trap 'rm -f -- "$staged"' EXIT
  artifact="grok-$version-linux-aarch64"
  options=(--fail --silent --show-error --location --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-time 120)
  curl "${options[@]}" "https://x.ai/cli/$artifact" -o "$staged" ||
    curl "${options[@]}" "https://storage.googleapis.com/grok-build-public-artifacts/cli/$artifact" -o "$staged"
  printf '%s  %s\n' 235612a56544557bef8cac1b4384a1c17e817df857e640f3f945a2d848fdec13 "$staged" | sha256sum -c --status
  chmod 700 "$staged"
  "$staged" --version | grep -Eq "^grok ${version//./\\.}([[:space:]]|$)"
  mv -f -- "$staged" "$destination/grok"
)

export SAPLING_RUNTIME_MODE=shared SAPLING_RUNTIME_HOME="$project/.runtime/android-tools" SAPLING_NO_OPEN=1
if [[ "$mode" == prepare ]]; then
  install_grok
  exec /bin/bash "$project/kernel/scripts/linux/bootstrap.sh" ensure-dependencies
fi
install_grok &
# The APK binds its app-private secret here. With it, the project answers only
# the APK's WebView (cookie) and internal callers holding the service token.
if [[ -s /run/saplingagent-client-secret ]]; then
  SAPLING_CLIENT_SECRET="$(< /run/saplingagent-client-secret)"
  export SAPLING_CLIENT_SECRET
fi
exec /bin/bash "$project/Saplingagent.sh" --platform linux start --no-open
