# Shared AI manager

The kernel's on-demand AI account service owns the per-user AI account catalog,
authorization and renewal. Project-specific model selection, AI workers,
conversation state and MCP remain in the project.

- `client.mjs` discovers, starts and attaches to the manager.
- `server.mjs` owns authenticated local IPC and the idle lifecycle.
- `local.mjs` and `ipc.mjs` define transport ownership and message protection.
- `runtime.mjs` prepares the independently runnable kernel module closure.
- The account modules discover supported official local sources and maintain a
  shared default and credentials in the per-user `local-secrets/`.

Start the service through an application backend or the setup UI. It has no
always-running service registration. Credentials stay in the per-user data home
after the process exits. Its transient IPC and ownership records are managed
independently of any project directory. No raw provider or IPC message is
written to logs.

See [CONTRACT.md](CONTRACT.md) for operations and lifecycle. See
[test/lifecycle.test.mjs](test/lifecycle.test.mjs) for synthetic process-level
validation. Older kernels use their existing own-project configuration and do
not participate in the shared service.
