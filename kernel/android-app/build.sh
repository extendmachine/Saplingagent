#!/usr/bin/env bash
set -euo pipefail

native="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
root="$(cd "$native/../.." && pwd -P)"
folder="${1:-}"
if [[ ! "$folder" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$ ]]; then
  printf '%s\n' 'Usage: bash kernel/android-app/build.sh TERMUX_PROJECT_FOLDER [OUTPUT_APK]' >&2
  exit 2
fi
output="${2:-$root/dist/Saplingagent-Android.apk}"
payload="${SAPLING_ANDROID_STANDALONE_PAYLOAD:-}"
manifest="$native/AndroidManifest.xml"
# Bump only for a launcher-only rebuild of the same kernel version (0-99).
launcher_revision=0
standalone=false
link_options=()
if [[ -n "$payload" ]]; then
  payload="$(cd "$payload" && pwd -P)"
  manifest="$native/standalone/AndroidManifest.xml"
  standalone=true
  link_options+=(--rename-manifest-package org.saplingagent.android.standalone)
  for item in assets/debian.tar.gz assets/project.tar.gz assets/start.sh \
    lib/arm64-v8a/libproot.so lib/arm64-v8a/libproot_loader.so \
    lib/arm64-v8a/libtalloc.so lib/arm64-v8a/libandroid-shmem.so; do
    [[ -s "$payload/$item" ]] || { printf 'Missing Android payload: %s\n' "$item" >&2; exit 1; }
  done
fi
sdk="${SAPLING_ANDROID_SDK:-${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/Library/Android/sdk}}}"
jdk="${SAPLING_ANDROID_JDK:-${JAVA_HOME:-}}"
studio_jdk='/Applications/Android Studio.app/Contents/jbr/Contents/Home'
if [[ -z "$jdk" && -x "$studio_jdk/bin/javac" ]]; then jdk="$studio_jdk"; fi
if [[ ! -x "$jdk/bin/javac" || ! -x "$jdk/bin/keytool" ]]; then
  printf '%s\n' 'Set SAPLING_ANDROID_JDK to a JDK 17 or later.' >&2
  exit 1
fi
tools="$sdk/build-tools/36.0.0"
platform="$sdk/platforms/android-35/android.jar"
for tool in aapt2 d8 zipalign apksigner; do
  if [[ ! -x "$tools/$tool" ]]; then
    printf '%s\n' 'Install Android SDK Build-Tools 36.0.0 and set SAPLING_ANDROID_SDK.' >&2
    exit 1
  fi
done
if [[ ! -f "$platform" ]]; then
  printf '%s\n' 'Install Android SDK Platform 35.' >&2
  exit 1
fi
version="$(node -p 'require(process.argv[1]).version' "$root/kernel/manifest.json")"
# versionCode follows the kernel version: MAJOR*1000000 + MINOR*10000 + PATCH*100 + revision.
# Kernel 1.0.3 gives 1000300, above the earlier fixed codes 2 and 3, so installs stay upgradable.
if [[ ! "$version" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)$ ]] || (( BASH_REMATCH[2] > 99 || BASH_REMATCH[3] > 99 )); then
  printf 'Kernel version %s cannot be mapped to an Android versionCode.\n' "$version" >&2
  exit 1
fi
version_code=$(( BASH_REMATCH[1] * 1000000 + BASH_REMATCH[2] * 10000 + BASH_REMATCH[3] * 100 + launcher_revision ))
mkdir -p "$root/.cache" "$(dirname "$output")"
stage="$(mktemp -d "$root/.cache/android-apk.XXXXXX")"
signing="$root/local-secrets/android"
lock=''
cleanup() {
  if [[ -n "$lock" ]]; then rmdir "$lock" 2>/dev/null || true; fi
  rm -rf -- "$stage"
}
trap cleanup EXIT

install -d -m 700 "$signing"
keystore="$signing/signing.p12"
password="$signing/signing-password"
if [[ ! -f "$keystore" ]]; then
  mkdir "$signing/.create-key.lock" || { printf '%s\n' 'A signing key is already being created.' >&2; exit 1; }
  lock="$signing/.create-key.lock"
  if [[ ! -f "$keystore" ]]; then
    umask 077
    if [[ ! -f "$password" ]]; then openssl rand -hex 24 > "$password"; fi
    "$jdk/bin/keytool" -genkeypair -storetype PKCS12 -keystore "$stage/signing.p12" \
      -storepass:file "$password" -keypass:file "$password" -alias saplingagent \
      -dname 'CN=Saplingagent Local' -keyalg RSA -keysize 2048 -validity 10000
    mv "$stage/signing.p12" "$keystore"
  fi
  rmdir "$lock"
  lock=''
  umask 022
fi
if [[ ! -f "$password" ]]; then
  printf '%s\n' 'The existing Saplingagent signing key requires its password file.' >&2
  exit 1
fi

cp -R "$native/res" "$stage/res"
printf '<resources><string name="project_folder" translatable="false">%s</string><bool name="standalone">%s</bool></resources>\n' \
  "$folder" "$standalone" > "$stage/res/values/project.xml"
mkdir -p "$stage/gen" "$stage/classes" "$stage/dex"
env JAVA_HOME="$jdk" "$tools/aapt2" compile --dir "$stage/res" -o "$stage/res.zip"
env JAVA_HOME="$jdk" "$tools/aapt2" link -I "$platform" \
  --manifest "$manifest" --java "$stage/gen" \
  ${link_options[@]+"${link_options[@]}"} \
  --min-sdk-version 26 --target-sdk-version 34 --version-code "$version_code" --version-name "$version" \
  -o "$stage/resources.apk" "$stage/res.zip"
"$jdk/bin/javac" --release 8 -classpath "$platform" -d "$stage/classes" \
  "$stage/gen/org/saplingagent/android/R.java" "$native"/src/org/saplingagent/android/*.java
"$jdk/bin/jar" cf "$stage/classes.jar" -C "$stage/classes" .
env JAVA_HOME="$jdk" "$tools/d8" --min-api 26 --lib "$platform" \
  --output "$stage/dex" "$stage/classes.jar"
(
  cd "$stage/dex"
  zip -q -0 "$stage/resources.apk" classes.dex
)
if [[ "$standalone" == true ]]; then
  (cd "$payload" && zip -q -0 -r "$stage/resources.apk" assets lib)
fi
"$tools/zipalign" -f 4 "$stage/resources.apk" "$stage/aligned.apk"
env JAVA_HOME="$jdk" "$tools/apksigner" sign --ks "$keystore" \
  --ks-key-alias saplingagent --ks-pass "file:$password" --v4-signing-enabled false \
  --out "$stage/signed.apk" "$stage/aligned.apk"
env JAVA_HOME="$jdk" "$tools/apksigner" verify "$stage/signed.apk"
mv "$stage/signed.apk" "$output"
printf 'Signed APK: %s\n' "$output"
