# Kernel version and source publication

Since the owner's 2026-10-19 correction, Saplingagent has one version, **kernel 1.0.4**. The installed `kernel/manifest.json` version is authoritative. Git branches, source SHAs and application names identify source/customer projects, not another Saplingagent version. Do not invent a separate product version.

The setup page, standalone controls, footer, Bash menu and downloader use this manifest. Missing/invalid installed metadata is unavailable; the historical0.90 baseline is diagnostics only. `GET /api/release`, `config/release.json`, and receipt fields `releaseVersion`/`productVersion` remain deprecated wire/metadata aliases for older tools. Current displays do not use a separate product label. The new `/api/release` implementation reads the kernel manifest first; only pre-kernel legacy apps use its old file fallback. A kernel update may leave a legacy compatibility file untouched, so it is not runtime authority.

Freeze the code and set the owner-selected three-part version in `kernel/manifest.json`. Run `node kernel/build-manifest.mjs --maintainer` to update package, lock and configuration mirrors and hashes, then run it with `--check`. Test and integrate main first. Promote to release when requested and preserve its showcase content. `node kernel/scripts/verify-release.mjs --ref release --main MAIN_SHA --version 1.0.4` verifies committed identity, mirrored metadata, complete hashes and code equality. Source packages and bootstrap receipts expose `kernelVersion` (1.0.4) and the exact `sourceCommit`; releaseVersion is an equal compatibility alias.

A branch push is not a formal GitHub Releases publication. Create a new immutable tag and publish assets only in authorized publication scope, then verify tag/release/download correspondence. For a corrected publication at the same declared kernel version, use a distinct build-revision tag such as `v1.0.0+rev.2`. Keep package metadata at the declared kernel version and verify the revision tag with `--tag`. Preserve existing tags and history; an explicitly authorized mistaken-label correction needs old-target evidence and expected-old-value checks. Never describe a tag alone as published assets.

## Required GitHub Releases assets (owner rule, 2026-12-09)

Every GitHub Release carries the source packages and the Android APK, each with its `.sha256`, all built from the exact release commit `RELEASE_SHA` (the tag target):

| Asset | Command |
| --- | --- |
| `Saplingagent-macOS-X.Y.Z-<sha8>.zip` | `node kernel/scripts/package-macos.mjs RELEASE_SHA OUT` |
| `Saplingagent-Linux-X.Y.Z-<sha8>.zip` | `node kernel/scripts/package-linux.mjs RELEASE_SHA OUT` |
| `Saplingagent-Windows-X.Y.Z-<sha8>.zip` | `node kernel/scripts/package-windows.mjs RELEASE_SHA OUT` |
| `Saplingagent-Android-X.Y.Z-<sha8>.zip` (Termux) | `node kernel/scripts/package-android.mjs RELEASE_SHA OUT` |
| `Saplingagent-Android-Standalone-X.Y.Z-<sha8>.apk` | `bash kernel/android-app/build-standalone.sh RELEASE_SHA OUT/Saplingagent-Android-Standalone-X.Y.Z-<sha8>.apk` |

Build the APK from the maintainer checkout so it is signed with the existing key in `local-secrets/android/` (a new key breaks updates of installed apps); check `apksigner verify --print-certs` against the previous release APK. Before upload, audit every ZIP for private data, check each `delivery.json` (`kernelVersion`, `sourceCommit`) and the APK's `versionName`/`versionCode` and embedded `delivery.json`, and run the APK payload once offline (import `assets/debian.tar.gz` as an ARM64 container, extract `assets/project.tar.gz` at `/opt/saplingagent/Saplingagent`, run `assets/start.sh`) to confirm it reaches `ready` without downloads. After `gh release create vX.Y.Z --verify-tag`, download all assets and confirm the checksums and byte equality. A release without the APK is incomplete.

Old labels0.90/0.91/0.92 are recognized by the new comparator as0.9.0/0.9.2/0.9.3, without rewriting old manifests or backups. Their shipped updaters consider0.9.4 a downgrade. Use the new tooling's explicit `kernel/cli.mjs --root TARGET check/update` once, as documented in docs/kernel-version-migration.html. Live-target checks, conflicts, explicit update risk acknowledgement, backups and manual restoration remain. Do not regenerate a recipient baseline or overwrite custom app/core edits.
