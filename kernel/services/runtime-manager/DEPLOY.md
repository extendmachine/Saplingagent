# Runtime deployment

The native launcher opens `/__saplingagent/runtime` at the actual allocated public
port. This lightweight page is served by the existing gateway; it needs no Vite
build, extra service or fixed port. It shows project metadata and owned process
status, not live per-service health monitoring. Use Open app for the business UI.
Restart remains on the status page. Stop app waits for owned exits before reporting
success; a lost connection means shutdown is unconfirmed. After a confirmed stop,
reopen the native app to start again. Closing a browser tab does not stop services.
Open logs requests Finder/Explorer for this project's logs folder, without exposing
log contents through HTTP. Missing log folders and failed open requests are reported.
An old page refuses a different project if the OS reuses its port; reopen the right
native app to obtain its current address. These changes require one normal cold
restart to load the new runtime controller; native activation changes require the
launcher rebuild documented by that service. Windows folder dispatch has automated
argv tests; native Windows desktop acceptance remains separate.

Launch via `Saplingagent.sh start` after project installation, or project-local Node `scripts/dev.mjs` for development. First adoption requires stopping the previous launcher and starting the new one once. The manager itself has no install step. Keep the launch window open. If this project's built-in AI is unavailable, the application can still start and open Settings → Configure AI.

Configured loopback listeners: public gateway frontPort5173, internal Vite vitePort5174, control runtimeManagerPort4314, Agent4310, workspace4311, builder4312, optional PDF4313. These are starting values: unified startup selects the next available distinct loopback port for each listener; foreign owners are never killed. Follow the actual URL printed by the launcher. PDF is unnecessary on main and only launched when its selected source exists. New branch/project dependencies must be installed first by the installer or the AI adding the feature; restarting does not run package installation implicitly. The gateway keeps the same browser origin during frontend/backend restart, streams SSE, and forwards Vite WebSocket upgrades.

Select a branch or historical version, then Restart app. Restart backend retains Vite when its endpoint mappings are unchanged; otherwise it refreshes Vite within the same restart. Recovery URL: `/__saplingagent/runtime`. It remains available if the frontend or an application service fails to start, or an older UI lacks controls. Repair the selected source, dependency installation or service configuration, then retry. Restart app reloads project/frontend/backend source, registrations and internal port settings without closing the launcher. The persistent manager/bootstrap is loaded at launch; installing a different controller version requires that version’s initial launch.

TASK-20261021-001 fixes a gateway count that could remain busy after the browser
disconnected from a streamed mutation. The gateway now drains that response until
upstream termination, while keeping pending writes and service drain checks active.
Load this change with a normal cold restart of the owned runtime; Restart app does
not replace its persistent gateway. An already stranded counter in an old process
is not reset by changing files. Inspect active work and ownership before any manual
recovery; do not delete maintenance locks or kill foreign services. No launcher
rebuild, dependency installation, application-data migration or version bump is
required for this JavaScript-only controller change.

Startup health budgets are 20 seconds per service and 120 seconds for authenticated Agent/MCP; they do not limit AI turns. Shutdown terminates only owned groups with TERM, four-second wait and bounded KILL fallback. Manual SIGKILL cannot guarantee cleanup. No automatic restoration of source or application data. Legacy direct backend callers are outside gateway accounting; finish their operations before restarting an older version. Current UI restores an unsent draft; older UIs may not. Persisted workspace sessions and credentials are retained.

## Windows x64 candidate (TASK-20261011-030)

Native Windows10/11 x64 uses the shared kernel/contracts/local-process.mjs OS contract. Project Node and native executable dependencies remain local. App Server uses codex.exe with file credential storage; OpenCode uses its selected opencode.exe, local XDG data/config/cache/state. The manager and command cancellation stop only their owned live PID trees with taskkill /PID /T /F; POSIX detached process-group behavior is retained. Windows shell commands use ComSpec cmd.exe /d /s /c, regardless of an inherited Git Bash SHELL. HTTP/SSE/permissions remain unchanged, including Full Access. Windows forced termination is abrupt; finish active operations before restart, and externally detached programs or forced parent death cannot guarantee cleanup. Native Windows10 auth/model/restart acceptance is pending; current host checks are macOS/synthetic. Start with bash Saplingagent.sh in Windows Git Bash; platform guide ../../docs/windows-install.html. No actual credentials, global environment or running production processes are changed by this candidate.

TASK-20261014-002: selected public/control ports are bound with ascending retry; internal ports are probed then passed to owned children. Cold start and both restart scopes retry internal bind conflicts up to eight attempts, preserving foreign owners. Built-in Node services and Vite report the actual bound port through a startup-only IPC channel before HTTP probing or proxy routing starts. Project commands keep their existing readiness protocols. The startup acknowledgement uses the [Node TCP listen diagnostics channel](https://nodejs.org/download/release/v24.21.0/docs/api/diagnostics_channel.html#event-tracingnetserverlistenasyncend) in the supported Node toolchain. After owned shutdown, occupied internal ports advance automatically; unchanged available mappings stay stable. Restart can apply internal starting-port edits; public/control changes are preferences for a later cold launch. .runtime/runtime-address.json contains current ports/URL/instanceId/PID, never credentials. Normal shutdown removes only the matching instance record.

OpenCode starts on demand. The `openCodePort` shown in settings is a preference. If another process occupies it at that time, the OpenCode CLI binds an available loopback port and reports it to the Agent. The Agent contacts only the address reported by its own CLI. See the [pinned OpenCode listener implementation](https://github.com/anomalyco/opencode/blob/v1.19.0/packages/opencode/src/cli/cmd/serve.ts) and its [assigned-port behavior](https://github.com/anomalyco/opencode/blob/v1.19.0/packages/opencode/src/server/server.ts).


## Generated project processes

Use [project service registration](../../../docs/project-services.html). Conventional backend/<service>/server.mjs,server.cjs or server.js joins Restart app automatically. Excluded infrastructure: runtime-manager,stdio MCP,and demand-started ai-config. Independent project frontends, workers and other runtimes use config/services.json, with argv/cwd/dependencies/readiness specified when the AI creates them. There is no extra user startup terminal. Invalid registrations are rejected before live services stop; fix the file and retry in-page. Worker readiness is process-only; transactional services should implement the shared drain endpoints and opt in.

Kernel0.91 maintenance is invoked from the direct control page. Do not close its independent progress tab while old app services stop. Worker copies live under .runtime/kernel/jobs, logs under logs/kernel-manager. Source restore is explicit. On failure inspect its state and runtime recovery; a failed model connection is not a failed source checksum. Existing Restart app still reloads registered business services. No Git operation is needed.

0.9.3 adds project identity to runtime discovery/status, a drained control-port stop action for the native project launcher, and bounded cold-start internal bind-conflict retries. The browser management service is demand-started kernel infrastructure, independent of business restart; it delegates all business lifecycle to this manager. Copied foreign-root discovery is not this app. See ../../kernel/launcher/CONTRACT.md.

TASK-20261027-004 loads after one normal stop and cold launch of this project's
controller. Then Restart app/backend can recover a service whose former port was
claimed by another project, preserving the public URL. The frontend is refreshed
when backend/custom endpoint maps change. Repeated races and port exhaustion stay
visible in runtime recovery; inspect logs/runtime-manager and retry. Do not kill
other projects to reclaim the old port. This controller-only fix requires no native
launcher rebuild, dependency update or application-source/data migration.


## Configure AI from the application

Open the main page's top-right Settings, then Configure AI. The runtime gateway
starts a short-lived local bootstrap and opens/reuses the independent setup page
in the default system browser. Preparation is asynchronous; repeated clicks share
one job. Opening setup leaves current application services running. Save work
before changing credentials: the first write pauses the owned app. Choose Finish
& restart after saving AI settings; the existing application resumes after the
configuration host exits. Project identity, folder, icon and compiled launcher
are not reset or rebuilt. If the browser cannot open, copy the displayed
loopback URL into a new tab's address bar. Do not replace this with a fixed-port
link or disable setup Host/Origin checks. Errors/slow startup point to
logs/project-launcher; bash Saplingagent.sh configure --ai-only opens this same
AI-only flow. Plain configure remains full project setup.
This JavaScript controller change requires one cold launch for existing running
instances; it does not require rebuilding the native app. Current kernel 1.0.2.

## Run several static frontends

In a project that is ready to run, add `"frontendMode": "static"` to its
`config/runtime.json`, preserving its existing settings. Choose **Restart app**.
The public URL and settings page stay at the same address. The gateway serves
the built site, so Vite, its file watcher and its development WebSocket can exit.
Edit the source normally and choose **Restart app** to publish the next build.
To resume live editing with HMR, select `"frontendMode": "development"` or remove
the setting, then choose **Restart app**. This choice applies to one project.

The build runs `npm run build` in `front/` using the project's Node/npm.
The default public output is `front/dist/index.html` at the URL `/`.
For a custom static build, set `frontendDist` to its public output directory
relative to `front/` and `frontendBase` to the mount declared in your build
configuration, for example `/notes/`. Visiting the gateway root then redirects
there. Keep server-rendered apps and custom Vite development middleware in
development mode, or register their required services separately. Static mode
serves GET/HEAD files and the application's client-side routes.

A build needs the frontend's installed dependencies, disk space for a project-local
staging copy and temporary memory for its compiler. The controller checks a complete
copy before publishing. A failed rebuild leaves the last successful page available
and reports the error in Settings. For a new app without a successful build, open
`/__saplingagent/runtime`. Run `npm run build` in `front/`, check the configured
output and its nonempty `index.html`, then choose **Restart app**. Once rebuilt,
reload open pages to fetch the new asset names.

中文：同时运行多个已开发完成的应用时，可在各自的 `config/runtime.json` 中添加
`"frontendMode": "static"`，然后在设置中选择“重启应用”。这会编译并显示本项目的网页，
空闲时无需运行 Vite。修改页面后再次“重启应用”即可更新。需要边编辑边预览时，
将值改回 `"development"`，再重启。自定义静态构建还可填写输出目录
`frontendDist` 和与构建设置相同的网址前缀 `frontendBase`。
构建失败时请打开项目状态页，在 `front/` 运行 `npm run build` 检查报错；
确认生成了 `index.html` 后重试。
