# Saplingagent changelog

## 1.0.4 — Android standalone app and phone control (2026-12-09)

- Run Saplingagent on ARM64 Android: the Termux launcher opens an existing Termux project, and the standalone APK "Saplingagent (Local)" hosts Debian, Node and the project inside the app. versionCode follows the kernel version.
- Only the app's own page can reach the project's local services; other apps on the phone get 401 `APP_CLIENT_REQUIRED`.
- Keep the phone awake while AI work runs (with a keep-screen-on reminder) and ask once for the battery-optimization exemption that vendor freezers need.
- Settings → Configure AI opens the AI setup page in the app on devices without a browser, and Finish AI setup returns to the chat.
- Optional phone control: after the owner turns on the "Saplingagent phone control" accessibility service, the Agent gets `phone_*` MCP tools to read the screen, tap, type, scroll, press keys and open apps or links. The loopback bridge accepts only this app's secret and forgets its port when it stops.

## 1.0.3 — Independent runtimes and credential file references (2026-12-04)

- Restore independent AI settings, engine processes and sessions for each project.
- Use the official Codex, Grok Build or Claude API settings file, choose another file, or explicitly upload a project-local snapshot. Referenced files are read on demand. Sign in again with the provider when a login expires.
- Keep the app and settings available if AI authentication expires. Finish AI-only configuration to reload the idle project Agent while other services keep running.

## 1.0.2 — Shared AI accounts (2026-12-03)

- Set one Shared AI default for your OS user. New projects can use it automatically, and existing projects can opt in from Configure AI. A project can keep its own AI scheme.
- Authorize shared Codex through the official ChatGPT sign-in. The manager serializes renewal across projects and discovers supported local Grok Build logins and Claude API credentials. Custom shared API schemes are also available.
- Run one on-demand manager for your OS user. It closes after the last project disconnects and pending operations finish. Each project keeps its own conversations, engines, MCP and workspace.
- Use the complete 1.0.2 source to start new projects with the matching application Agent runtime. Kernel-only upgrades preserve existing application source. Update the application Agent separately to enable Shared AI in a customized project.

## 1.0.1 — Focused development context (2026-12-03)

- Open the bilingual local development guide for service boundaries, contracts, adding a feature and recovery.
- Ask a built-in agent to use `project_context` with a topic to find relevant service files and short local contract excerpts. Exact directory names locate custom features, including multilingual names.
- Get the guide and focused lookup in the complete source package. Kernel-only updates preserve the existing application.
- Connect Grok Build with the official CLI and import your local account credentials. The imported access token and conversations stay in the project.
- Verify managed listener ownership before forwarding traffic, select an available OpenCode listener, and release locks after failed tool startup.

### Updated Codex catalog

- Pin Codex CLI 0.171.0 on macOS, Linux, and Windows. Refresh models in chat to choose GPT-6.2 Sol or Astra when available for the current account. Existing conversation selections and the automatic model preference are retained.
- Prepare the project Codex directory before native tool probes. The launcher rebinds an existing project to the new tool version on the next start after updating the kernel.

## 1.0.0 — Platform-specific installation and shared tools (2026-11-19)

- Install on macOS, Windows or headless GNU/Linux. The Bash installer detects the platform, allows manual selection and defaults to Linux when detection fails.
- Share compatible Node/npm, AI tools and verified public npm tarballs across projects. Keep credentials, dependencies, conversations, ports and shutdown independent per project.
- Set `"frontendMode": "static"` in `config/runtime.json` and restart the app to serve a built frontend through the existing gateway. Development mode retains Vite hot reload.
- Reduce background status polling and improve Dock shutdown and recovery. Native macOS launchers need a rebuild to pick up the Dock changes.
- Kernel updates retain schema 3, layout 1 and application API 1. A full source download includes application changes; a kernel-only update preserves the recipient’s application code.

### Codex login import revision (2026-11-19)

- Use the local user’s Codex login when Configure AI is launched with the project’s own `CODEX_HOME`. If no separate login file is available, direct users to official sign-in or file upload.
- Existing 1.0.0 installations can apply the revised kernel from the normal kernel update screen. The public source revision is tagged `v1.0.0+rev.2`.

### Chat and runtime reliability

- Recover failed chat restores without leaving the UI running; isolate event cancellation from status polling and give chat headers a120-second transport budget.
- Skip individually invalid session files unchanged. Save terminal metadata after permanent response rejection, retain true request outcomes, and keep visible unsaved output available to copy.
- Close replaced Codex transports and ignore stale events. An unconfirmed Stop keeps only its own task reserved, without terminating other conversations.
- Correct Windows environment syntax, clean cancelled startup/transient build/early-exit helpers by ownership, and observe/retry shutdown failures.
- Keep logging best-effort, Git optional locking disabled, and recover only proven-dead version-label owners. Preserve unknown locks and shared tool generations.

## 0.9.9 — AI settings without rebuilding your project (2026-10-29)

- Settings → Configure AI now opens a dedicated account/provider/model/MCP page. Project name, folder, icon, existing app and conversation history are retained.
- Finish & restart saves pending AI edits, closes the configuration host, removes its owned temporary sibling and resumes the existing app. The first AI change safely pauses owned services before changing credentials; read-only opening does not reset project configuration.
- Add `bash Saplingagent.sh configure --ai-only` for macOS and Windows Git Bash. Plain `configure` retains full project setup. Update English/Chinese notices, errors and help.
- Include the existing Codex account model selector and conversation handoff from main. Kernel version, package metadata, tag and downloaded source receipts use 0.9.9; historical tags/assets remain unchanged.
- Automated and macOS browser/lifecycle checks are recorded separately from real authentication, model requests and native Windows acceptance. Source ZIPs are not pre-signed native installers.

## 0.9.8 maintenance — Codex account model selection (2026-10-29)

- Add a per-conversation Codex account model picker and catalog refresh, retaining the native thread, saved history and composer draft on model-only changes.
- Report the server-confirmed model separately from the requested model; disclose default substitutions and catalog failures, and reject unavailable explicit choices.
- Preserve fixed API profiles and other engines. Deploy matching Agent, Workspace, frontend and kernel contract together; kernel-only upgrades do not replace custom chat code.
- This is an update to the main/release branches at kernel0.9.8; existing public tags and GitHub Release assets remain unchanged.

## 0.9.8 — AI setup from Settings and restart port recovery (2026-10-28)

- Add Settings → Configure AI, with an asynchronous per-project job, verified short-lived A / external B handoff, session reuse, English/Chinese progress/errors and a copyable address fallback. Preserve setup access checks; opening setup alone does not stop the app.
- Recover occupied internal ports across cold startup, backend and full app restart; keep public/control listeners stable and refresh frontend endpoint mappings when needed. Existing runtimes need a normal full exit/reopen.
- Include the clearly labelled GitHub-to-Saplingagent frontend workflow prototype in complete source. Repository analysis, generation and destination publication remain synthetic examples with no real backend effects. Kernel-only upgrades preserve customized application source and do not install this prototype.
- Declare kernel0.9.8 consistently in source/package metadata and guides; publish immutable v0.9.8 with macOS/Windows source ZIPs and SHA256 checksums. Historical tags/assets remain unchanged. Real-account and native Windows acceptance remain separate from automated and Mac fixture checks.

## 0.9.7 — Project identity and accumulated main improvements (2026-10-27)

- The complete seed uses the configured project folder name for the browser tab, independently from the native app name. Language changes preserve it; older runtime and missing-metadata fallbacks keep chat usable. The kernel exposes the separate read-only projectFolderName status field.
- Promote the checked main English/Chinese installation, setup, launcher, chat, errors and help; project-owned code/documentation use MIT with retained attribution. Historical tags and third-party terms remain unchanged.
- Include same-conversation AI switching with history handoff and compact top-right Settings navigation in the complete application source.
- Kernel-only updates preserve customized application frontend/backend. These application features require a deliberate matching application-source update; they are not automatically installed by Upgrade kernel. Existing native apps require an explicit rebuild for changed compiled launcher behavior.
- Keep schema3/layout1, publish a new immutable v0.9.7 tag and matching macOS/Windows source ZIPs/checksums. Real Windows/account acceptance is separate from automated checks.

## Main development — English/Chinese and MIT licensing (2026-10-23)

- Complete keyed English/Simplified Chinese user interfaces, project-local language persistence and localized error explanations/actions; preserve conversations and technical identifiers.
- Add independent bilingual user help. Kernel version remains0.9.6; this entry does not claim release/tag promotion.
- Replace the project-owned noncommercial policy with MIT permitting commercial use, modification and redistribution with retained copyright/license notice and upstream repository attribution. Third-party terms and historical release artifacts remain unchanged.

## 0.9.6 — External AI / MCP access

- Add an External AI / MCP option alongside built-in AI setup. Export local stdio client JSON after finalizing the project folder; external-only mode needs no built-in model account.
- Expose file, shell, project-context and Skills tools with current-OS-user Full Access. External clients retain their own approval policies; no root elevation or global client configuration changes.
- Register external MCP processes and coordinate configuration, rename, install/repair and kernel maintenance with ownership locks. Disconnect MCP clients before maintenance; normal app restart does not terminate their host AI.
- Include runtime request-drain/Dock shutdown fixes and the current application chat interface in the complete source snapshot. Kernel-only upgrades continue to preserve application-owned chat and customizations.
- Publish kernel0.9.6 with an immutable v0.9.6 tag and matching macOS/Windows source packages. Existing tags remain unchanged; native Windows, third-party GUI clients and real-model acceptance are separate checks.

## 0.9.5 — Project-relative configuration and safe handoff

- Run the complete configuration website and its helper in a visible, session-owned sibling folder (`../sapling-config-*`), with canonical source retained under `kernel/`.
- Derive managed configuration, dependency, cache and temporary output paths from the project; do not fall back to global home or system temporary directories.
- Coordinate setup, installation, login, native compilation and credential-ledger writes with ownership locks. Wait for owned processes to exit before rename, binary replacement and helper cleanup.
- Keep the native app small: check/install missing or changed local dependencies, then start the application. Preserve customer code, credentials, conversations and Git.
- Declare one kernel version, 0.9.5, consistently across the manifest, setup/controls, installation and source-package metadata. Existing tags and GitHub Release attachments are unchanged by branch promotion.

## 0.9.4 — Unified kernel version and contained source (owner review)

- Keep platform implementations, independent project/AI setup website, engine adapters, runtime manager and installer/build helpers under kernel/.
- Preserve application-owned chat, pages, MCP, Skills, configuration and data; ordinary app features use public kernel contracts and service registration. Full Access is unchanged.
- Retain thin legacy entries and Node-version metadata for existing native launchers. New launchers read canonical kernel defaults.
- Keep schema3/layoutVersion1 and explicit recovery/conflict review. Manifest path validation remains compatible; old numeric comparators require the documented one-time new-tooling transition.
- Kernel0.9.4 is the only Saplingagent version, authoritative in kernel/manifest.json. Remove dual product/kernel UI; legacy wire fields are aliases. Real Windows/account/model acceptance remains separate; no new GitHub Releases tag/assets publication is implied.

## 0.9.3 — Customer-local project setup and launcher (source distribution)

- Repair0.9.2 kernel-update compatibility: keep the launcher public facade under an already recognized kernel path and regression-check the shipped legacy validator.
- Install a local management kernel first and continue project name/icon/AI setup in the browser.
- Compile named macOS/Windows launchers locally with a pinned checksum-verified project-local Go toolchain.
- Explicit independent-folder rename, async progress, staged artifact replacement and unchanged-launcher reuse; preserve app/data/Git and previous usable output on failure.
- Root/instance-aware management, app open/restart/stop, and bounded startup port-conflict retry.
- Kernel0.92/schema3; product and customer identities remain separate. Release-branch source available; GitHub Release assets and tags are managed separately. Windows native acceptance remains pending.

## 0.9.2 — Git-free application and independent web kernel maintenance

- Fresh release snapshots do not initialize Git, select storage, connect remotes or merge application source. Existing customer Git is retained.
- Default page replaces Git/workspace controls with independent kernel/restart controls. User application pages, chat, MCP, Skills, demos and app dependency manifests remain editable and outside updates.
- Kernel0.91/schema3 has its own locked engine/setup dependencies and a built-in control independent of application frontend builds.
- Upgrade stages and verifies an immutable official release, drains tasks, hands off to a copied temporary worker, backs up/applies core, repairs core dependencies and restarts the complete app. Progress, retry and explicit manual recovery survive old runtime shutdown; no automatic rollback.
- Schema3 refuses obsolete baselines/plans/backups.0.9.1/schema2 users transition deliberately with a complete new0.9.2 folder; retain originals and reconcile app/data/configuration.
- Product release, independently installed kernel and user Git remain separate identities. Native Windows/model acceptance is not implied by synthetic/macOS checks.

# Changelog

## 0.9.1 — Explicit release identity (2026-10-17)

- Declare the product distribution once in config/release.json; show it separately from Kernel0.90 and customer Workspace Git history.
- Add read-only /api/release metadata, with explicit unavailable state instead of an old product fallback.
- Include product version and exact source commit in download receipts and source ZIP filenames.
- Verify committed code/main ancestry, release version, kernel hashes and exact tag target before publication. Use the owner-selected v0.9.1 release and correct erroneous public labels only with explicit owner instruction and saved provenance.
- Record actual checks/publication separately; native Windows and real model-account acceptance are not implied.

## Unreleased — Independent AI configuration

- Open a standalone bilingual local configuration page from the Bash launcher's Configure AI menu after installation.
- Sign in through official Codex browser/device-code authentication or save named custom Codex/OpenCode endpoint/protocol/model/API-key schemes.
- Keep keys private and retain blank-key edits; support optional model catalog discovery, scheme editing/default selection and Finish setup returning to the launcher.
- Start the selected OpenCode or API scheme without requiring ChatGPT login; preserve conversation bindings and current-user Full Access.
- Exact-version human review, real OAuth/provider inference and native Windows10 acceptance remain pending.

## Unreleased — Windows and automatic device installation (2026-10-11)

- Detect native Windows x64/ARM64 and Mac Intel/Apple Silicon automatically, including emulated terminals and Rosetta.
- Use one bilingual Saplingagent.sh entry on Mac and Windows Git Bash with project-local checksum-verified Node and shared install/configuration.
- Use native Windows Codex/OpenCode binaries, npm JS and owned PID-tree shutdown for restart/cancellation.
- Add English/Chinese Windows guides and clean Windows source ZIP packaging.
- Keep Full Access unchanged. Native Windows10 installation/login/model/restart acceptance pending.

## 0.1.0 — release candidate

- Start with a local React chat page and build application features through conversation.
- Stream official Codex App Server responses with GFM Markdown, session recovery, stop/retry and progress-based inactivity reminders.
- Provide 15 project MCP tools, 3 reusable Skills and current-OS-user Full Access.
- Keep local Git version controls and preserve old branch histories.
- Install pinned Node/Codex and locked dependencies inside the application folder on macOS 13.5+.
- Use each recipient's own Codex login; no shared developer credentials.
- Ship English UI, status/error messages, installers, project documentation, rules and Skills.
- Add PolyForm Noncommercial 1.0.0 licensing, commercial-permission notice and third-party boundaries.
- Package committed source with complete rules/Skills/license notices and SHA-256 manifests; exclude private runtime content and initialize recipient task records.

This candidate is pending exact-commit human acceptance and synchronization to main/testcode/release. No public GitHub release, commercial authentication registration, signed native application or cloud service is claimed.

## Claude Agent SDK candidate — 2026-10-12

Adds an independent Claude Agent SDK0.3.296 engine, project-local native binaries/state, API-key/custom Anthropic scheme configuration, engine/model chat selection and immutable resumable sessions. Streams, stops, errors and effective-progress monitoring reuse the current local Agent interfaces. Existing MCP/Skills and current-user Full Access are retained. The single Bash launcher installs and verifies the SDK. No claude.ai subscription login, automatic failover or real-provider quota guarantee is introduced. Candidate acceptance and main synchronization are recorded in the authoritative development index.
