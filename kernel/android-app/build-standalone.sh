#!/usr/bin/env bash
set -euo pipefail

native="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
root="$(cd "$native/../.." && pwd -P)"
ref="${1:-HEAD}"
output="${2:-$root/dist/Saplingagent-Android-Standalone.apk}"
cache="$root/.cache/android-payloads"
mkdir -p "$cache"
stage="$(mktemp -d "$cache/build.XXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
payload="$stage/payload"
assets="$payload/assets"
libraries="$payload/lib/arm64-v8a"
mkdir -p "$assets" "$libraries" "$stage/source"

# Each pinned package is from the official Termux source build. Only these
# compatibility binaries are used. No Termux APK or prefix ships in this build.
base=https://packages.termux.dev/apt/termux-main/pool/main
fetch_deb() {
  local name="$1" relative="$2" hash="$3" downloaded="$stage/$1.deb"
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --retry 2 --connect-timeout 15 --max-time 90 "$base/$relative" -o "$downloaded"
  printf '%s  %s\n' "$hash" "$downloaded" | shasum -a 256 -c
  mkdir "$stage/$name"
  bsdtar -xOf "$downloaded" data.tar.xz | bsdtar -xf - -C "$stage/$name"
}
fetch_deb proot p/proot/proot_5.1.107.104_aarch64.deb deecd14c8f2e05f2235d9edddc211ba288033091e10dbc06c0619a5af6f064db
fetch_deb talloc libt/libtalloc/libtalloc_2.5.0_aarch64.deb 556591f43bb773ad8777e1a29522640866a55f95dab71914418b94a8c58ad5a7
fetch_deb shmem liba/libandroid-shmem/libandroid-shmem_0.7_aarch64.deb 0da3a24d558b93c92bcf8d611e0826a99ff96e396b148e6cdf33b47c47c57ff6
prefix=data/data/com.termux/files/usr
cp "$stage/proot/$prefix/bin/proot" "$libraries/libproot.so"
cp "$stage/proot/$prefix/libexec/proot/loader" "$libraries/libproot_loader.so"
cp "$stage/talloc/$prefix/lib/libtalloc.so.2.5.0" "$libraries/libtalloc.so"
cp "$stage/shmem/$prefix/lib/libandroid-shmem.so" "$libraries/libandroid-shmem.so"

node "$root/kernel/scripts/package-android.mjs" "$ref" "$stage/source" > "$stage/source/package.json"
project_zip="$(node -p 'require(process.argv[1]).zip' "$stage/source/package.json")"
unzip -q "$project_zip" -d "$stage/source"
project="$stage/source/$(basename "$project_zip" .zip)"
folder=Saplingagent

# Use the ARM64 manifest rather than the mutable image tag. Android's Package
# Manager extracts native binaries as APK-owned executables at installation.
# The same container prepares the project at its in-app PRoot path
# (/opt/saplingagent/<folder>) with start.sh's prepare mode, so a fresh install
# has Grok Build, the AI tools and every locked dependency without downloading.
image=node:24.21.0-bookworm-slim@sha256:ba6b7d0ee561d9d49deb99e2b93c98632cc287b6cca1a6b18d66127054efa4dc
docker run --rm --platform linux/arm64 --mount "type=bind,src=$libraries,dst=/apk-libs" \
  --mount "type=bind,src=$project,dst=/src,readonly" \
  --mount "type=bind,src=$native/standalone/start.sh,dst=/build/start.sh,readonly" \
  --mount "type=bind,src=$assets,dst=/out" -e "FOLDER=$folder" "$image" \
  /bin/bash -euc '
    apt-get update -qq >&2
    apt-get install -y -qq --no-install-recommends ca-certificates curl git patchelf >&2
    patchelf --replace-needed libtalloc.so.2 libtalloc.so /apk-libs/libproot.so
    for lib in libproot libtalloc libandroid-shmem; do patchelf --remove-rpath "/apk-libs/$lib.so"; done
    apt-get purge -y -qq patchelf >&2
    apt-get clean
    rm -rf /var/lib/apt/lists/*
    project="/opt/saplingagent/$FOLDER"
    mkdir -p /opt/saplingagent
    cp -a /src "$project"
    env -i HOME=/root LANG=C.UTF-8 PATH=/usr/local/bin:/usr/bin:/bin \
      /bin/bash /build/start.sh "$project" prepare >&2
    # Tool bindings compare exact mtimes, but tar keeps whole seconds: round the
    # recorded files and their fingerprints to seconds so the phone matches.
    node -e '"'"'
      const fs=require("fs"),file=process.argv[1],receipt=JSON.parse(fs.readFileSync(file,"utf8"));
      for(const tool of Object.values(receipt.tools||{})){const f=tool.fingerprint;if(!f?.real)continue;
        const seconds=Math.floor(f.modified/1000);fs.utimesSync(f.real,seconds,seconds);f.modified=seconds*1000;}
      fs.writeFileSync(file,JSON.stringify(receipt,null,2)+"\n");
    '"'"' "$project/.runtime/tool-bindings.json"
    # Keep dependency trees, their receipt and the tool bindings. Drop download
    # caches, temporary/lock state and local-secrets (recreated per install).
    rm -rf -- "$project/local-secrets" "$project/.cache" "$project/logs" \
      "$project/.runtime/tmp" "$project/.runtime/launcher-tmp" "$project/.runtime/launcher-build" \
      "$project/.runtime/go-path" "$project/.runtime/linux-node.flock" \
      "$project/.runtime/android-tools/staging" "$project/.runtime/android-tools/cache" \
      "$project/.runtime/android-tools/locks" /root/.npm /root/.cache
    tar --format=gnu --hard-dereference -C "$project" -czf /out/project.tar.gz .
    rm -rf -- /opt/saplingagent
    tar --format=gnu --hard-dereference --exclude=./dev --exclude=./proc --exclude=./sys \
      --exclude=./run --exclude=./etc/hosts --exclude=./etc/hostname --exclude=./etc/resolv.conf \
      --exclude=./.dockerenv --exclude=./apk-libs --exclude=./src --exclude=./build --exclude=./out \
      --exclude=./tmp/* --exclude=./usr/local/lib/node_modules/yarn -C / -czf /out/debian.tar.gz .
  '
cp "$native/standalone/start.sh" "$assets/start.sh"
SAPLING_ANDROID_STANDALONE_PAYLOAD="$payload" bash "$native/build.sh" "$folder" "$output"
output_dir="$(cd "$(dirname "$output")" && pwd -P)"
(cd "$output_dir" && shasum -a 256 "$(basename "$output")") > "$output.sha256"
