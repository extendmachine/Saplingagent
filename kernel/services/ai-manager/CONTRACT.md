# Shared AI manager contract

One on-demand manager per system user and canonical Saplingagent data home.
Applications using different kernel copies discover the same authenticated local
endpoint. The protocol version is checked before attaching. The application
continues to own its AI worker processes and sessions.

## Project connection

`openAIManager({ home, sourceHome, env, signal } = {})` in `client.mjs` opens a
project backend or setup session's lease. Production uses the same per-user
default home; explicit directories allow isolated testing. The client exposes
`pid`, `generation`, `closed`, `call(method, args)` and `close()`. One open
backend connection counts as one lease, regardless of the number of browser
tabs or model turns.

The service uses a Unix socket on macOS and Linux and a named pipe on Windows.
The handshake authenticates the service generation. Messages use authenticated
encryption with separate request and response keys, including on Windows where
a pipe name is discoverable. The per-generation transport key stays in the
private owner receipt. Credential RPCs are internal and do not carry conversation
history, attachments, or workspace operations.

| Method | Purpose |
| --- | --- |
| `list` | Read redacted account metadata and the shared default identifier |
| `discover` | Check the supported sources for the current system user |
| `resolve` | Resolve the selected account for a project-owned engine; renew within the manager when supported |
| `saveApi` and `setDefault` | Save an API connection and change the shared default |
| `startCodexLogin`, `getCodexLogin`, `cancelCodexLogin` | Manage one official authorization attempt |

The owner record contains no provider credentials. Protocol errors return
bounded codes, never upstream diagnostic bodies. `AI_MANAGER_DISCONNECTED`
means the connection closed; the client does not replay a request with an
unknown outcome. `AI_MANAGER_VERSION` means a different protocol generation is
running. A project can reconnect before its next operation.

## Ownership and shutdown

The launcher and daemon claim separate, atomically published ownership records.
A competing client waits for authenticated readiness. Dead generations are
recovered only after the process identity is checked; cleanup names the old
generation's files. The service does not kill a process identified only by a
PID in a file.

After the final lease disconnects, the daemon waits for pending credential
operations and a short idle grace period, closes its account handlers, removes
its endpoint and owner receipt, and exits. A new attach during the idle grace
cancels the exit. Once shutdown starts, new clients wait for a new generation.
Normal project termination stops only the project's own workers.

All manager code comes from the caller's installed kernel. The full module
closure is staged in a verified content-addressed directory in the per-user
data home. An existing shared Node is reused when available; otherwise the
executable is linked or copied into the manager's runtime. The daemon does not
execute from, or keep open, the project or disposable configuration capsule.
