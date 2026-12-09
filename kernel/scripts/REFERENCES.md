# Git storage and source delivery references

Checked 2026-10-12 for TASK-20261012-010 (Codex). Official pages accessed; no login required to read. Runtime compatibility: Git with init -b/switch (2.28+) on supported macOS / Git for Windows.

| Source | Official URL | Purpose | Authentication |
| --- | --- | --- | --- |
| Git init | https://git-scm.com/docs/git-init | Explicit initial branch and project-local Git metadata | None |
| Git remote | https://git-scm.com/docs/git-remote | Customer origin / author upstream configuration | Host credentials when contacting private remotes |
| Git fetch | https://git-scm.com/docs/git-fetch | Fetch source history without checkout/push | Repository access as required |
| GitHub default branch | https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-branches-in-your-repository/changing-the-default-branch | Default customer source/clone branch | GitHub repository admin for mutation |

Do not embed tokens/passwords in remote URLs. Local configuration is not publication authorization. Installation never creates a hosted repository/PR or pushes. No credential added by this task.

## Source license — checked 2026-10-23, TASK-20261023-010

| Source | Official URL | Purpose | Authentication |
| --- | --- | --- | --- |
| Open Source Initiative — MIT | https://opensource.org/license/mit | Standard MIT text for project-owned source/documents; commercial use with retained copyright/permission notice including this project's upstream URL | No login to read |

The owner explicitly replaced the previous noncommercial policy. Dependencies, imported materials and provider authentication keep their own terms. Historical release artifacts were not rewritten.

## Android preview — checked 2026-12-07, TASK-20261207-001

| Source | Official URL | Purpose | Authentication |
| --- | --- | --- | --- |
| Termux | https://github.com/termux/termux-app#installation | Install the ARM64 terminal app and check Android process limits | None |
| Termux PRoot-Distro | https://github.com/termux/proot-distro | Install Debian 12 and use the isolated bind and process-lifetime options | None for public Debian images |
| Codex authentication | https://learn.chatgpt.com/docs/auth | Enable device-code sign-in when needed and use the existing Codex login | The user's own ChatGPT account |
| Android Emulator | https://developer.android.com/studio/run/emulator | Validate on an Android ARM64 emulator | None |
| Termux RUN_COMMAND | https://github.com/termux/termux-app/wiki/RUN_COMMAND-Intent | Start the phone project from its launcher using a per-app permission | Termux command permission |
| Android WebView | https://developer.android.com/develop/ui/views/layout/webapps/webview | Display the local Saplingagent gateway in the APK | None |
| Android app signing | https://developer.android.com/studio/publish/app-signing | Sign the locally installed launcher | Locally managed signing key |
