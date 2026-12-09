# AI project entry point

@rules/README.md

Before development, modification, commits, tests, deployment or documentation work, read `rules/README.md` in full and follow its task routing.

Before the first substantive modification, provide the rules-reading receipt defined there. Before every final conversational reply, including ordinary chat and read-only review, and before committing, provide its eight-field completion-review receipt. Receipts report results; they do not request approval. Read-only tasks stay unregistered; minimum registration and missing-file initialization follow `rules/README.md`.

Also read:

1. `FINAL_GOAL.md`
2. `TODO.md`
3. `AI_TASKS.md`
4. Task-related Markdown in the relevant service directory.

For parallel tasks, locate the authoritative index under rule 14. A worktree snapshot is not a live ownership record. `rules/README.md` is the single source of public control rules; do not duplicate the full rules here.

## Project-specific notes

Maintain only concise project guidance here. Do not remove the import, required reading or public-rule priority. Put detailed requirements in `rules/` and progress in `TODO.md`/`AI_TASKS.md`.

- Project name: Saplingagent. Local Agent, workspace, app-builder, MCP and Skills are implemented. The starting point is a single chat page; default navigation has a compact Settings entry to runtime management; optional legacy Git modules remain application-owned. Check goal/status files for actual validation and limits.
- New persistent project processes must participate in Restart app: use conventional backend discovery or config/services.json, including dependencies and readiness. See kernel/services/runtime-manager/CONTRACT.md and docs/project-services.html; the AI creating the feature completes this integration.
- Source directories: frontend `front/`, backend services `backend/`, human HTML documentation `docs/`. `services/` is an index only; public-rule service path examples map to actual backend directories.
- Full Access is the user's explicit decision: frontend/chat/main/backend/MCP/Skills/dependencies/configuration may be edited as the current OS user, with no MCP directory allowlist or mandatory compilation/per-operation confirmation. This does not elevate to root. Restore only on explicit user request; see `backend/app-builder/`.
- Runtime task registration is nonblocking and records actual modifications, without copying conversation text. Runtime records do not establish human acceptance, Git approval or publication completion. Earlier protected-directory policies in historical TASK005–009 were superseded by TASK010–013.
- Keep only `main`, `adobe-replica` and `release` as named branches. Since 2026-10-15, main is the owner’s development/testing branch; release is the public default/distribution and showcase branch. Shared changes land on main before a requested release promotion; presentation media stays only on release. Preserve branch-specific content and older history; see rule04. Local `.worktrees/coordination/` is detached and remains the authoritative development index when present. Do not create a competing index. Sequential candidate work can remain detached to honor the three-branch constraint, with independent service commits and the owner-authorized main workflow in rule04.
- User-facing installation, setup, main UI, errors and help support English and Simplified Chinese with shared language conventions and keyed resources. Preserve protocol IDs, actual paths and user conversation data. Project-owned source and documentation use MIT, permitting commercial use while retaining the copyright/license notice and upstream repository URL; third-party terms and authentication rights remain separate.

- Customer delivery: release source snapshot with no Git metadata, Git initialization, storage prompt or default Git/version controls. Never erase an existing customer's Git on reinstall/update. Users can independently create their own repository; publication needs their explicit instruction. Maintainer branches remain main/adobe-replica/release.

- Maintainer owner instruction (2026-10-12): after appropriate self-checks, synchronize authorized work directly to main and push without another confirmation. See rule04 for scope. Report actual verification and do not invent human acceptance. This standing authorization belongs to the original maintainer repository and does not transfer to recipient projects. Follow the main-first and release-only showcase policy in rule04. An explicit main-only request leaves release untouched; other branches synchronize only within the requested scope.

- The independent kernel covers install/update, complete restart, AI connection/configuration and engine adapters; read kernel/CONTRACT.md and kernel/DEPLOY.md. Chat UI, workspace/context, page builder/read, MCP and all default/custom Skills/plugin registrations are application-owned and freely editable, including mixed application entries/styles/build/dependency files. Kernel updates/restores do not own those paths. Full Access is unchanged. Never regenerate a recipient baseline to hide local core edits; maintainer-owned core changes regenerate/check the manifest before publication. Schema3 isolates core UI/dependencies and releases legacy Git/React controls; it replaces schema2 and the unreleased broad prototype and rejects obsolete automatic update/recovery plans.

- Customer launcher workflow: script prepares the local kernel; A copies a self-contained configuration capsule outside the project and exits; B saves project/AI settings, stops owned processes, renames and builds the native app in the final project; B hands back to A and exits; A verifies ownership/exit and deletes the external capsule. Opening the tiny app checks/installs local dependencies and starts the project. Preserve full-folder source/data/Git and unchanged Full Access. See kernel/configuration/CONTRACT.md and kernel/launcher/CONTRACT.md.

- macOS apps remain ordinary Dock applications. Normal Quit/Command-Q stops only their owned startup and existing project services; closing a browser tab does not stop them. Configuration must wait for native app/helper exit before rename or launcher replacement. Existing exported apps need an explicit rebuild for changed native behavior; preserve the application cluster and Agent Full Access.

- Before publication, verify the exact code/main SHA, then the declared kernel version, release SHA/tag and downloaded package metadata. Follow contracts/release.md and scripts/verify-release.mjs; use the owner-selected kernel version without inventing an increment. Preserve public tags by default; explicit owner correction of a mistaken label requires old-target/publication evidence and expected-old-value checks. Saplingagent has one version: the kernel version from kernel/manifest.json, currently 1.0.4. Git SHAs identify source; legacy product/release fields are compatibility aliases.

- GitHub Releases (owner rule 2026-12-09): every release ships the macOS/Linux/Windows/Android-Termux source ZIPs plus the standalone Android APK, each with `.sha256`, built from the exact release commit and the APK signed with the existing `local-secrets/android` key; see contracts/release.md.

- All platform implementation and the setup website belong in `kernel/`; see `kernel/AGENTS.md` and `kernel/CONTRACT.md`. Ordinary application features belong outside it and register services through `config/services.json`. External compatibility files are forwarding entries only. Explicit user-requested kernel maintenance remains possible with unchanged Full Access.

- Configuration storage: derive managed paths from the actual project. Temporary configuration B runs only in a session-owned direct sibling `../sapling-config-*`; persistent project config/cache/data/output stays project-local. Approved third-party tools/download caches follow the rule11 exception. No system-temp/home fallback for project settings or data. Internal canonical ownership paths and explicit read-only account imports are valid; Agent Full Access is unchanged. See docs/configuration-storage.html and kernel/configuration/CONTRACT.md.

- Runtime Configure AI opens a separate AI-only settings mode. Keep project identity/folder/icon/native App intact; save account/provider settings and finish to resume services. Installation and plain configure retain full setup. See kernel/configuration/CONTRACT.md.

- Approved shared tools (2026-11-03): reuse compatible local CLIs/Node/Go, otherwise install into a per-user versioned tool library; portable mode remains available. Only third-party tools/engine SDKs/download caches use this exception. Project data, credentials, sessions, application dependencies and process ownership stay independent. Read rule11 and kernel/tooling/CONTRACT.md.

- AI configuration, engine processes and state are project-local. Supported provider credentials may be read at their original user-selected location on demand. Explicit uploads remain local to the project. Settings can replace the current project’s idle Agent without restarting the frontend or other services; see kernel/configuration/CONTRACT.md.
