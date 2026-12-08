#!/bin/bash
set -euo pipefail
project="$1"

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

install_grok &
# The APK binds its app-private secret here. With it, the project answers only
# the APK's WebView (cookie) and internal callers holding the service token.
if [[ -s /run/saplingagent-client-secret ]]; then
  SAPLING_CLIENT_SECRET="$(< /run/saplingagent-client-secret)"
  export SAPLING_CLIENT_SECRET
fi
export SAPLING_RUNTIME_MODE=shared SAPLING_RUNTIME_HOME="$project/.runtime/android-tools" SAPLING_NO_OPEN=1
exec /bin/bash "$project/Saplingagent.sh" --platform linux start --no-open
