# Runtime lifecycle and gateway contract

## Project status page (TASK-20261019-048)

The existing GET `/__saplingagent/runtime` is the lightweight launcher status page,
independent of application Vite. It refreshes every two seconds while visible, pauses polling while hidden, refreshes on return, and shows project name,
installed kernel version, actual project directory/public URL, runtime phase and
managed service process IDs/ports. Running means the owned process has not exited;
it is not a continuous health claim. Overall ready means startup checks passed.
Assigned ports are configuration, not assertions that listeners are healthy.
The page stays open after restart; Open app opens the business page separately.
Restart additionally accepts optional `instanceId`; the page always sends its
observed identifier and mismatches return409, while old scope-only callers remain
compatible. This prevents stale tabs operating a different runtime at a reused port.
The HTML response pins its owning applicationRoot. A later status from another
project at the reused port disables all actions and never rebinds the old page.

GET `/api/runtime/status` preserves existing fields and adds `projectName` (read-only
config/project.json name, falling back to the folder name), `kernelVersion` (installed
kernel/manifest.json version or null), `url` and `canStop` (idle or retryable failed
shutdown). `services[].port` now also covers
built-in services, using the effective runtime port mapping; `healthCheck` identifies
process-only workers. No environment, commands, credentials or log contents appear.
Metadata reads never initialize or repair project configuration.

POST `/api/runtime/stop-and-wait` accepts exactly `{instanceId:string}` for the
instance observed by the page. After the existing busy/drain checks it waits for
owned child process termination, then returns200 `{stopped:true,instanceId}`. Only
after flushing this acknowledgement does the existing owner shutdown callback close
the controller/gateway. Busy work returns409; shutdown failures return503 and remain
retryable. A changed instance returns409 `RUNTIME_INSTANCE_CHANGED`. Lost transport
or a client timeout never establishes stopped; reconnect explicitly to inspect the
live runtime. The original POST `/api/runtime/stop` retains its202 contract. If an
earlier close failed, that legacy/Dock action retries owned termination before202
and before the owner callback; another failure keeps the controller available and
returns503 instead of permanently refusing on the closed manager's drain gate.

POST `/api/runtime/open-logs` accepts the same instance-only body and requests that
macOS Finder or Windows Explorer open only this project's existing logs directory.
It returns200 `{requested:true}` after dispatch; no folder UI visibility guarantee.
The system folder opener starts with the project parent as its working directory
so it does not retain the project directory as a rename-blocking working directory.
Paths, commands, PID arguments, query parameters and additional fields are rejected.
An unavailable/symlinked logs directory or unsupported platform returns503. All
actions keep the existing Host/Origin/script-token checks; no browser token or new
daemon is introduced. Closing the browser does not stop the project. After verified
stop the page stops polling and tells the user to reopen the native app to start it.

The operating-system launcher owns one persistent runtime manager. `frontPort` (5173) is its same-origin streaming HTTP/WebSocket gateway; Vite runs on `vitePort` (5174). `runtimeManagerPort` (4314) also exposes loopback control. The gateway survives frontend and backend restarts. No arbitrary commands, paths or PIDs are accepted through HTTP; project-owned startup metadata is read from disk.

- GET `/api/runtime/status`: instanceId, generation, phase, busy, canRestart, jobId, scope, services [{name,pid,running}], error {code,message,service?}.
- POST `/api/runtime/restart`: optional JSON `{scope: "all" | "backend"}`; defaults to all. 202 returns jobId/status. Concurrent requests share one job. All stops/relaunches frontend and all owned backends; backend preserves a running frontend only while its endpoint mappings remain unchanged; otherwise it expands to all within the same job. Generation advances when the selected frontend and backend services are healthy.
- GET `/__saplingagent/runtime`: persistent English project-status/recovery page with status, restart choices, confirmed stop, logs-folder action and Open app. It works even if a selected older UI has no restart button or Vite fails. Non-control `/api/*` streams to Agent; other HTTP/WebSocket traffic goes to internal Vite without buffering SSE.
- Internal POST `/internal/runtime/prepare` and `/internal/runtime/release`: existing Bearer token required on each backend. Prepare atomically refuses active writes, AI, Git operations or unsaved sessions; prepared services reject new mutations with 503. Shared gate is `kernel/contracts/runtime-drain.mjs`.

While preparing/restarting, the gateway rejects new ordinary mutations. Outstanding gateway writes refuse restart; supported services also gate direct authenticated callers. Legacy versions lacking drain endpoints use Agent session-running checks and gateway accounting. This fallback cannot observe direct legacy backend callers; finish their work first. A branch switch is a separate Git operation; choose a version first, then Restart app. Dirty files are saved by the existing Git switch API. No automatic chat resend, rollback, root elevation or new MCP protections.

A disconnected browser does not complete a mutation. The gateway continues consuming
its upstream response, including when the browser left before response headers,
until that response ends or the upstream transport fails/closes. Aborted uploads
that receive no response also release their accounting when the upstream request
terminates. Each request releases its count once; browser disconnect and request
upload completion alone do not release it. This avoids both stranded busy counts
and premature maintenance while a streamed write still runs. An upstream transport
failure is not proof of business completion: existing service preparation/drain
checks remain required before any stop or restart. GET/HEAD cancellation still
closes its upstream request. No endpoint, payload or ownership rule changes.

The current checkout determines service entrypoints on every restart. PDF is optional and launched only if its source exists. Restart app applies changed internal ports while keeping the live public/control addresses. The persistent controller itself loads with the launcher; ordinary project/frontend/backend changes do not require exiting it. Dependencies newly introduced by a branch must be installed with its installer before restarting. Older frontend versions may not implement draft restoration; persisted sessions and project credentials remain on disk.

`openCodePort` defaults to 4315. The manager passes its selected value as a loopback preference for the lazily started Agent-owned child. If occupied when that child starts, OpenCode binds an available port itself. The adapter reads the actual loopback address announced by its own child before contacting it. Runtime status and discovery retain `openCodePort` as the preference. Backend/all restart and Agent shutdown terminate only the owned child process group. OpenCode is accessible to the Agent and has no public gateway route.

Only manager-owned child process groups are stopped. Failed startup remains observable and retryable through the gateway, including frontend failure. Same configured loopback Host/Origin rules apply to control and proxy traffic; script mutations require Bearer authentication. No CORS or browser token exposure. Responses/logs omit credentials, conversation content and raw child diagnostics. Lifecycle deadlines bound startup/shutdown, not AI turns.

## Windows x64 candidate (TASK-20261011-030)

Native Windows10/11 x64 uses the shared kernel/contracts/local-process.mjs OS contract. Project Node and native executable dependencies remain local. App Server uses codex.exe with file credential storage; OpenCode uses its selected opencode.exe, local XDG data/config/cache/state. The manager and command cancellation stop only their owned live PID trees with taskkill /PID /T /F; POSIX detached process-group behavior is retained. Windows shell commands use ComSpec cmd.exe /d /s /c, regardless of an inherited Git Bash SHELL. HTTP/SSE/permissions remain unchanged, including Full Access. Windows forced termination is abrupt; finish active operations before restart, and externally detached programs or forced parent death cannot guarantee cleanup. Native Windows10 auth/model/restart acceptance is pending; current host checks are macOS/synthetic. Start with bash Saplingagent.sh in Windows Git Bash; platform guide ../../docs/windows-install.html. No actual credentials, global environment or running production processes are changed by this candidate.


## Ascending ports (TASK-20261014-002)

config/runtime.json ports are preferred starting values. The unified launcher selects distinct available loopback ports at or above each start (public frontPort first), without rewriting configuration or stopping occupied services. After owned shutdown, cold start and both restart scopes recheck internal ports, retaining each prior selection when available and otherwise searching upward. Configured preference changes also apply during restart. Public/control listeners stay fixed until the next cold launch. Internal bind conflicts retry up to eight launch attempts, stopping only partial owned children and rebuilding service port mappings/argv each time. Non-port startup failures are reported without automatic retry. A foreign listener is never terminated. Port exhaustion reports PORT_UNAVAILABLE.

GET /api/runtime/status additionally returns ports containing frontPort, vitePort, runtimeManagerPort, agentPort, workspacePort, builderPort, pdfEditorPort and openCodePort. Manager-created children receive their selected existing SEED_*_PORT values, including SEED_FRONT_PORT and SEED_VITE_PORT. Host/Origin checks use actual public/control ports.

.runtime/runtime-address.json is ignored local discovery metadata: {instanceId,pid,ports,url}. It contains no token/credential/conversation. The launcher writes it atomically once listeners bind, and removes it only if still owned by this instance on normal shutdown. Diagnostics checks its instanceId against runtime status before trusting it. Stale or another-root metadata must not claim readiness.

## Complete project restart (2026-10-15)

Full restart is the default for both the HTTP endpoint and manager method. Before stopping any process, reread the current checkout's service plan. Include conventional Node entrypoints in backend/<service>/server.mjs,server.cjs or server.js, excluding runtime-manager,mcp-runtime and demand-started ai-config. Optional config/services.json registers independent projects, frontends, non-Node services or workers, and can override/disable a discovered service.

Manifest: {version:1,services:[...]}. Each service has a unique name (lowercase letters,digits,hyphens or underscores), optional enabled:false, cwd (relative to application root, default root), command (argv array, no implicit shell) OR file (Node entrypoint relative to cwd), optional args,port (preferred loopback port),dependsOn (service names),env (non-secret strings),healthPath (HTTP path; default /health for discovered services and / for registered services),healthCheck ('http','tcp' or 'process'), timeoutMs (100–300000; optional readiness deadline), and drain (opt in to the existing busy/prepare/release protocol). HTTP readiness requires2xx; JSON ready:false remains unready. A process-only worker has no assigned port unless explicitly requested. Missing entries/cwd,duplicate names,unknown dependencies,cycles and invalid manifests are rejected before stopping live services.

Project services receive PORT,SEED_SERVICE_PORT and a shared SEED_SERVICE_PORTS JSON map plus SEED_<SERVICE_NAME>_PORT variables. Name hyphens become underscores. Command/args/env support literal ${PORT} and ${ROOT} substitution. Node/npm resolve through the project's running Node runtime; other executables are explicitly configured by the application author. Existing project ports are retained where available; new preferred ports skip occupied/assigned listeners. No foreign process is terminated. Status services adds optional port and project flags, never commands, environment values or credentials.

Start in dependency order and stop in reverse actual launch order. Removed/disabled services stop without relaunch; new services join the next restart. Gateway/control stay alive. Internal configured port changes can be applied by Restart app; public gateway/control addresses remain fixed for the live instance, with new public preferences applied on the next cold launch. Errors keep recovery available for correction and retry. Successful full restart refreshes the frontend even without sessionStorage. Existing conversation/draft recovery remains best effort, without resending messages.

## Kernel maintenance handoff — product0.9.2

Kernel control routes and payloads are defined in kernel/CONTRACT.md v3. Gateway hosts the standalone control at /__saplingagent/kernel independently of Vite. Maintenance takes a synchronous busy gate, prepares drain-capable owned services and refuses active writes/tasks. On handoff failure it releases prepared gates. On accepted202, scripts/dev.mjs closes all owned app processes and exits; a separately copied detached loopback worker applies staged kernel bytes, repairs only kernel dependencies and starts the app. No automatic source rollback. Kernel runtime address may change; use worker's verified readiness URL. Shutdown callback is supplied by the process owner, never an arbitrary PID or shell command from HTTP.

## Project launcher lifecycle (0.9.3)

GET /api/runtime/status additionally returns applicationRoot (canonical absolute root). Discovery records also contain root; root/instanceId matching prevents another copied application's metadata from claiming ownership. Authenticated POST /api/runtime/stop drains work through prepareMaintenance then invokes the owned launcher shutdown callback, returning202; busy work returns409. The independent management page uses the control port and service token; it never kills by port/name. Cold-start internal bind collisions retry allocation at most8 times while retaining bound public/control listeners and stopping only previously owned children. Existing restart address stability remains; non-port failures are reported rather than retried indefinitely.

## Application and AI readiness

Runtime status reports `aiConnection: builtin | external-mcp`. The latter is derived only from saved `config/mcp-access.json` with both enabled and externalOnly true. Both modes use the Agent HTTP service's `GET /health` process readiness for app startup and restart. The app and its settings can open with an absent, expired or temporarily unavailable model login. `GET /api/status` continues to report built-in chat, authentication and MCP readiness separately. Embedded chat requires a usable provider. External MCP conversations run in the user's external client. Malformed MCP settings fail with INVALID_MCP_CONFIG before replacing existing service processes.

External stdio MCP processes are owned by their AI clients and remain independent of Restart app and Dock Quit. Kernel maintenance rejects active MCP connections before its handoff; it never terminates the external client host.


## Project language (TASK-20261023-010)

GET /api/runtime/language returns {language,supported:["en","zh"]}. POST accepts only {language:"en"|"zh"}, persists config/ui-language.json atomically and returns the same object. Existing local Host/Origin/Bearer checks apply; invalid input400/INVALID_LANGUAGE, filesystem failure503/LANGUAGE_SAVE_FAILED. Reading uses the saved project choice, then Accept-Language, then English; reading never writes. No inference, restart or credential change. See ../../localization/CONTRACT.md.

The standalone status page and kernel controls render the shared `runtime-messages.mjs` catalog and localized error explanations. Language changes update the document in place. Embedded controls/footer accept `{type:'saplingagent:language',language:'en'|'zh'}` only from their parent at the identical origin. Receiving a message never persists or echoes it; a successful direct selector save notifies the parent. Status controls still require matching root/instance identity, and a confirmed stop halts polling. Display language never changes protocol IDs, source paths or process ownership.


## Project folder title (TASK-20261027-001)

GET /api/runtime/status adds projectFolderName: the nonblank folderName saved in config/project.json, trimmed and limited to 160 characters; missing/invalid metadata falls back to the actual root basename. It is separate from projectName (the native app display name). This optional additive field is read-only, uses the existing local access checks and never initializes or returns the complete configuration. Application browser tabs can display it as plain text. Older controllers lack the field; applications may use the basename of their existing applicationRoot response until a cold controller restart. No account, runtime lifecycle or version change.

## Restart port recovery (TASK-20261027-004)

The same allocator/retry path handles cold startup, Restart app and Restart backend.
Service declarations/commands and busy gates are checked before stopping owned
children. Allocation runs after shutdown; it also rechecks OpenCode's preferred port
and custom-service ports. A backend restart expands status.scope to all if frontend
startup endpoint maps change (including SEED_SERVICE_PORTS), its own port preference
changes, or the frontend is no longer running. Restarting an unchanged healthy
backend cluster preserves the frontend PID. The public/control URLs, instanceId,
configuration files and conversation data stay unchanged.

Gateway HTTP/WebSocket routes use the new manager configuration. Every relaunched
child gets the new selected environment; custom commands re-expand ${PORT}. Only
a complete ready result increments generation and atomically refreshes this
instance's runtime-address.json ports. Directly managed Node services and Vite
first confirm their actual listener through a one-time child IPC message. The
manager then checks HTTP readiness and enables their proxy routes. A competing
listener cannot answer their preflight requests or receive proxy traffic. Custom
commands and project services keep their HTTP/TCP/process readiness interfaces.
For custom HTTP/TCP probes, the manager also verifies that the child remains
alive through a brief startup window. Confirmed child bind failures retry even
when output arrives just after process exit. Bind-retry exhaustion retains truthful
failure/recovery controls with partial owned attempts stopped. Port exhaustion is
PORT_UNAVAILABLE. An old Agent's untracked provider is not killed by its port;
pre-existing listeners are skipped. Provider authentication/readiness failures
remain provider failures, not permission to blindly retry or terminate processes.

This changes the persistent JavaScript controller. Existing running instances
require one normal owned stop and fresh launch to load it; an in-page restart
cannot replace the controller. No native rebuild or dependency update is required.


## Open AI setup from Settings (TASK-20261028-002)

The runtime page exposes Configure AI / 配置 AI. POST /api/runtime/configuration/open
accepts only {instanceId}, using the existing local Host/Origin/Bearer and exact
runtime-instance validation. It returns202 {configuration:{id,phase}} immediately.
GET /api/runtime/configuration returns {configuration}; phase is idle, starting,
ready or failed. Starting may include slow:true. Ready includes the verified
loopback url and browserRequested:boolean; failed includes a sanitized error code.
No account/token/command/path inputs or credential outputs are accepted.

A job is shared across both control handlers on the manager. Repeated starts
reuse the pending job; after completion, another click reopens/reuses a verified
configuration session. During preparation the existing gateway-write counter
prevents competing normal restart/stop/maintenance. Client disconnection does
not cancel the job. Slow startup stays pending until the owned A actually exits;
there is no timeout that releases the gate while A is still writing. Existing
setup build/lock deadlines remain. All exit/error paths release the counter once.

The public kernel/configuration/runtime.mjs launchConfiguration(root) operation
spawns fixed project-local Node/launcher A without shell or inherited configuration
parent PID. A exits after reporting B; the bridge verifies B identity and health,
then requests the OS browser opener. It never calls openConfiguration in the
resident runtime. Copy/paste the displayed address into a new browser tab if the
OS opener fails; do not navigate across origins or weaken setup request checks.
Opening AI settings does not stop services or call a model. The runtime bridge
requests configurationMode:'ai', never the full project setup mode. The first
AI credential/profile change prepares an owned maintenance pause; Finish closes
authentication, hands back to A, waits for B exit and cleanup, then resumes the
existing app. Identity, folder, icon and native launcher are retained. Another
live full-setup capsule is reported as a mode conflict instead of reusing it. Invalid request400, stale instance/busy409, startup errors
are reported by the job. Logs remain logs/project-launcher. Older runtimes need
one normal cold launch; no native rebuild or version increment is required.

## Partial service shutdown (2026-11-17)

Stop attempts every owned service in reverse dependency order and includes the frontend. A second attempt targets retained failures. The control and status listeners stay available while a child may still be alive. Status reports SERVICE_STOP_FAILED and the services still owned. After all children exit the controller closes its listeners, cleans its discovery record and exits. A legacy asynchronous stop request can include the observed instanceId and returns 409 if the instance changed.

## Static frontend mode

The per-project `config/runtime.json` setting `frontendMode` accepts
`development` (default, Vite HMR) or `static`. Status includes the effective
`frontendMode`; in static mode there is no `front` child PID, Vite listener or
WebSocket. The numeric `ports.vitePort` remains a compatible preference.
The gateway first applies its local Host/Origin and request checks, then serves
the existing runtime/help/kernel and streaming Agent API routes as usual.
Other paths in static mode accept GET/HEAD within the configured mount, provide
file content types, validators and ranges, and use index.html for extensionless
HTML navigations. Missing assets return 404.

Cold launch and Restart app run the project's `front/package.json` build script.
Backend restart reuses a successful matching build, rebuilding on mode, endpoint
or mount changes and when recovering a failed build. `frontendDist` defaults to
`dist` relative to `front/`. `frontendBase` defaults to `/`; custom builds set
their own base and use the matching trailing-slash gateway mount. The gateway
snapshots only ordinary public output into `.runtime/static-frontend/`, skips
dotfiles and rejects links. It switches snapshots after successful completion
and retains the old one for already streaming requests. Shutdown retires the
snapshot and a later build reaps abandoned snapshots from dead owners.
The application owns its normal build output and custom build command.
The kernel defines no new service, process-sharing or credential boundary.


## Project-local AI configuration

The token-authenticated configuration capsule uses POST
`/api/runtime/ai-config/prepare` and `/api/runtime/ai-config/release`.
Both expect the runtime `instanceId` and capsule `ownerPid`. Prepare
verifies the local and sibling AI-only session receipts and the live owner.
It drains and stops only the owned Agent after active requests finish or
are stopped by the user. A busy Agent returns 409 before any settings change.
The matching owner releases the hold after saving and closing any native
login jobs. The manager starts only the Agent on its existing port and
returns `{instanceId,prepared:false}`; prepare returns `prepared:true`.
Application URL, generation, other child PIDs and conversation data stay
available. While the Agent is paused, its gateway returns `AI_CONFIGURING`.
Restart and controlled shutdown of that runtime wait for the hold to end.
If the capsule process exits, the manager resumes its own Agent. If the
Agent cannot resume (for example, a foreign service claimed its port), the
rest of the project stays running and runtime status reports the failure.


## App-only loopback access (TASK-20261208-001)

When the environment contains `SAPLING_CLIENT_SECRET` (32–256 URL-safe
characters; a malformed value stops startup), the gateway, its WebSocket
upgrade, the control port and the Vite development server accept a request only
if it carries the `sapling_client=<secret>` cookie or `Authorization: Bearer
<service token>`. This applies to every method, including GET. Missing proof
returns 401 `APP_CLIENT_REQUIRED` (upgrade: 403). Host/Origin/Fetch Metadata and
existing Bearer rules still apply afterwards. Internal callers (launcher CLI,
native launcher status, maintenance worker, frontend readiness) send the service
token. The shared check is `kernel/contracts/client-secret.mjs`. Without the
variable, desktop behaviour is unchanged. Only the standalone Android APK sets it
today; other Android apps can forge headers but cannot read its app-private
cookie or token.

## Opening AI setup without a browser (TASK-20261208-002)

When `/api/runtime/configuration` reports `phase:"ready"` with
`browserRequested:false` (Android WebView, headless hosts), the status page opens
the validated loopback setup address in the same page once per configuration id
(remembered in sessionStorage so returning to the page does not reopen it). The
address field stays as a fallback. A request that did open a browser is unchanged.
