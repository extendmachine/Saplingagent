# Project launcher and release source delivery

Run `bash Saplingagent.sh` from a complete project folder using macOS Terminal,
GNU/Linux Bash or Windows Git Bash. Installation prepares the required runtime
and opens the configuration page. Start and diagnostics operate on this project.

## Android Termux preview

`bash Saplingagent.sh android install` in ARM64 Termux sets up PRoot-Distro's
Debian 12 and delegates to the headless Linux launcher. The project uses
portable tools and lives in private Termux storage. `android start`,
`android configure` and `android doctor` use the same guest environment.
See [Android setup](../../docs/android-install.html). Create a local source
candidate from a committed ref with `node kernel/scripts/package-android.mjs HEAD dist`.

## Install a release snapshot

The remote `install.sh` resolves the public release branch to a commit and
downloads that commit's complete cross-platform source. An example for a new
Linux project in the current folder is:

```bash
curl -fsSL https://raw.githubusercontent.com/extendmachine/Saplingagent/release/install.sh | bash -s -- --platform linux --dir ./MyProject
```

Omit `--platform` for the first-install terminal menu. Both the one-line entry
and the local `bash Saplingagent.sh --platform linux install` accept
`auto`, `macos`, `linux` or `windows`. The command-line option takes precedence
over `SAPLING_PLATFORM`. The local launcher owns host detection and dispatches
to one platform installer. Automatic detection falls back to Linux when the
host is unknown. Use Windows Git Bash for a native Windows install.

`--download-only` leaves a source snapshot ready to move to another computer.
Its delivery receipt records the exact release commit and the platform as
`universal`. The first install on the target computer chooses the platform guide
and updates the receipt. The downloader prints the local command to run next,
including an explicit platform selection when supplied. Earlier release archives
retain their original platform-specific receipts and installer capabilities.
Archive validation and fresh-folder checks run before publication. A piped
installation gives the project launcher the controlling terminal for its prompts.

## Configuration boundary

`kernel/scripts/launcher/cli.mjs configure [--no-open]` checks the minimal kernel and initializes project-local runtime metadata without importing accounts. Short-lived A prepares the closed configuration backend and built `kernel/ui/setup` assets, copies them with an independent Node executable outside the project and launches B. A exits once B publishes its loopback address. B owns setup, project rename and native launcher compilation; credentials and outputs remain in the project. Finish setup starts project-local A with the cleanup receipt; B exits and A removes its verified temporary bundle after process exit. Closing a browser tab alone does not stop B. The app checks/installs application dependencies when the user opens it. See `kernel/configuration/CONTRACT.md` and `docs/project-launcher.html`.

Saved account/API schemes live in local-secrets; shared `kernel/contracts/ai-configuration.mjs` adapts them for Agent startup. A selected API or OpenCode scheme does not require ChatGPT login. Legacy explicit `login`, `opencode`, `logout` recovery commands remain. Running sessions are not rebound to changed providers; restart and create a new conversation after configuration changes.

## Runtime and package boundary

The launcher selects the pinned OS runtime within `.runtime/`, npm cache within `.cache/npm/`, and dependencies within each source module. It does not install globally, alter permanent environment settings, elevate permissions or import another project's credentials. Direct development commands in scripts/ remain internal maintenance tools; the supported recipient entry is the root Bash launcher.

`scripts/dev.mjs` owns the runtime-manager, persistent public gateway (5173), internal Vite (5174), Agent (4310), workspace (4311), builder (4312), optional PDF (4313) and OpenCode (4315). Restart app/backends and recovery routes follow kernel/services/runtime-manager/CONTRACT.md; do not kill unrelated services by port or name.

Source packagers export an explicit Git commit into a clean macOS/Windows ZIP with checksummed files, all rules/Skills/source/dependency declarations and fresh recipient records. No private state, installed dependencies, logs, worktrees or developer approvals. They are source deliveries, not offline model bundles or Clawtask imports. See kernel/scripts/macos/README.md and kernel/scripts/windows/README.md for OS contracts and honest pending native validation.


## Historical Git storage implementation (not in current delivery)

TASK-20261012-010, updated by TASK-20261012-012 and014: scripts/launcher/git-storage.mjs owns first-install storage selection and the explicit git action (menu5). Fresh own/follow repositories start release or the explicit SAPLING_GIT_BRANCH/delivery.json branch; local resets start empty main. The submenu has only choices 1 local, 2 own remote and 3 follow release (explicit numbered choice, no Enter default). Local mode prints a reset notice, deletes independent root .git metadata and initializes empty main without staging/commit/remotes; own mode adds/updates origin to an explicitly supplied credential-free URL; upstream mode fetches author upstream/release and preserves delivered files in an initialization commit based on the shipped ancestor. Without a manifest, the shipped tree must match fetched history. No push, pull, GitHub repository creation or PR. Local reset clears commits/objects/reflogs/branches/tags/aliases/index/config, preserving all working application/data/credential files. Own mode preserves current source/history/version unless SAPLING_GIT_BRANCH explicitly requests another branch. Local ignores delivery/branch defaults and always starts main. Own mode retains unrelated non-author remotes. Empty/interrupted repositories retry initial snapshot creation; setup success is stored only after completion in local Git config. Installation does not update source; deliberate upstream merges remain separate. Private/runtime snapshots are excluded, without adding MCP/tool permissions.

Repeat installation keeps configured branch/version. Legacy saved existing mode remains compatible on reinstall, but is no longer a menu choice. Storage choices 4 and 0 are removed; Diagnostics/Quit on the main launcher menu remain. Linked worktrees preserve shared configuration. Missing Git gives actionable installation guidance. Windows interactive install/git use foreground winpty when available; web setup/diagnostics bypass it. No dependency added. See ../docs/git-versions.html. Packagers default release and record sourceRef/sourceCommit/git.initialBranch in delivery.json schema2; explicit refs are allowed.


## Historical release bootstrap contract (TASK-20261013-001)

Root install.sh is a standalone Bash3.2-compatible new-folder downloader, separate from the one persistent Saplingagent.sh menu. Supported hosts: macOS Terminal and Windows Git Bash; flags --dir PATH, --lang en|zh, --download-only. It resolves only GitHub refs/heads/release over HTTPS, pins a40-character commit SHA, downloads/extracts the GitHub commit tarball into owned staging, validates archive paths/types and required complete-folder files, and reserves a fresh destination without merging into existing source. No Git history/global install/credentials/model request in the download. It records delivery.json sourceRef/sourceCommit/release Git defaults and initialization hashes. Failed downloads clean owned staging and preserve their failure status. New targets remain if a later installation fails; retry the existing Saplingagent.sh installer.

With an interactive terminal, restore /dev/tty as child input so curl | bash does not consume menu/Git selections as script text. Both install and the existing menu run in foreground; Windows native bridge remains unchanged. Noninteractive callers can use --download-only and start the launcher later. Install prepares current OS dependencies, calls shared recipient-records.mjs before Git setup to initialize unchanged fresh goal/task/AGENTS records once, and keeps pre-install customer records/Git with a warning. Packager uses the same helper without changing package manifests or source-record meanings. No developer acceptance transfer.

Follow mode replaces remote.upstream.fetch with a single selected-branch mapping and sets --no-tags; explicit branch overrides remain, saved-mode reinstall/current versions preserved. Fresh default release delivery never imports author main/testcode refs; previously imported branches are not deleted. Local empty main is independent customer history. This is source selection/Git configuration, not an Agent sandbox, path restriction or ban on explicit Git commands. Public branches remain manually accessible. Source updates remain deliberate; this bootstrap refuses existing targets.

Official sources, checked2026-10-13: https://docs.github.com/en/repositories/working-with-files/using-files/downloading-source-code-archives (commit snapshots/history), https://docs.github.com/en/rest/git/refs#get-a-reference (release object SHA/public API/rate limits), https://git-scm.com/docs/git-remote (fetch mappings), https://curl.se/docs/manpage.html (HTTPS/failure/timeout/retries). Public references; no login for this public repository. Default script https://raw.githubusercontent.com/extendmachine/Saplingagent/release/install.sh, repository https://github.com/extendmachine/Saplingagent. Model calls need customer's own account. Windows10 native acceptance remains separate from Mac/fixture checks.

TASK-20261013-004: Configure AI passes the caller's original CODEX_HOME (or removes the runtime override when absent) only to the independent setup service, enabling explicit local-file discovery. The service's owned OAuth child and actual chat App Server still force project-private local-secrets/codex. Installation never imports an account automatically; local/upload controls and API credentials are documented in docs/ai-configuration.html.

TASK-20261013-006: menu1 shows immediate start/final feedback. Install checks source separately from dependencies. source-update.mjs fetches/merges only the configured upstream-tracking branch in saved follow mode, preserving local/own/linked/historical selections. Clean tree/committed history, idle configured ports and Git2.38+ nonconflicting merge preflight are required for this installer update operation; they do not restrict Agent Full Access. Source changes trigger fresh Bash/OS bootstrap so new settings/dependencies load. Repair skips source. Internal SAPLING_SOURCE_UPDATE_DONE prevents duplicate checks during the owned continuation; Windows bootstrap passes its own native SAPLING_GIT_BASH path. No source reset, auto rollback, push/PR, credentials or model calls. See kernel/scripts/launcher/README.md.
