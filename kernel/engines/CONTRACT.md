# Claude adapter authentication contract

TASK-20261022-004, 2026-10-22. The existing ClaudeProvider constructor, start,
execute, interrupt and close interface is unchanged. Input comes from the shared
AI configuration contract. Each profile retains its providerId and model binding.

- `kind:api`: use its API key and normalized sdkBaseUrl; explicit noAuth uses the
  existing anonymous-endpoint placeholder. Subscription credentials are ignored.
- `kind:subscription`: require a nonempty oauthToken and use only
  CLAUDE_CODE_OAUTH_TOKEN for the official SDK process. Do not set an API key or
  custom inference endpoint. A missing/invalid token or unsupported kind fails
  closed with CLAUDE_AUTH_REQUIRED, without falling back to another scheme.

Inherited Claude/Anthropic authentication and cloud routing are removed before
selecting a profile. Authentication changes require the existing app restart;
running turns and saved sessions are not silently retried or reassigned. The
explicit application MCP environment clears credential and cloud selectors; the
SDK remains responsible for native tool subprocess behavior. Full Access means an
authorized tool can still read local files: this is not a credentials sandbox.

Ready/authenticated describe a loaded credential and successful local control/MCP
handshake only. They do not verify subscription eligibility, expiry, quota or model
access. No account/model request is sent just to save or select the scheme.
Provider errors are bounded and redact all loaded profile credentials; raw SDK
error causes, stacks and extra data are not forwarded as public error objects.
## Codex model catalog and selection (TASK-20261029-003)

`codex-models.mjs` reads every model/list page with cursor/nextCursor and rejects malformed, cyclic or excessive pagination without publishing partial results. IDs are native `model` values. Picker labels and reasoning options come from the returned catalog; no hard-coded model list is substituted. Catalog membership does not verify account access.

The shared provider contract accepts Codex modelId null or a bounded nonempty string and rejects provider overrides. `selectCodexModel` validates explicit account choices without fallback, uses a supported effort, and keeps API schemes fixed to their configured model. Only automatic selection may use the catalog default/first model when a preferred ID is missing, with a visible warning. `reportedModel` accepts a bounded native model field, never a selected-value substitute. Runtime persistence and HTTP behavior belong to Agent/workspace.

Claude and OpenCode list profiles with readable credentials. An unavailable key
or subscription token affects its own profile. The application keeps the user's
existing model and engine binding and can select another healthy scheme. A
profile retained across a concurrent settings edit cannot reuse a credential
that now belongs to a different origin or authentication kind.

## Grok Build account adapter (TASK-20261203-002)

The runtime starts the installed official Grok Build CLI in ACP stdio mode.
The account choice is `grok / sapling-grok-account / auto`. The adapter uses the
native account default and can report the active model setting when ACP provides
it. No usage or billed-model inference is derived from that setting.

AI setup can reference the official Grok account file or a selected JSON file.
Before a readiness check or turn, the adapter reads the current source and
checks the account expiry. It passes only the access credential to the project's
own Grok process. The original path and refresh token stay outside that process.
When ACP accepts inline `GROK_AUTH`, the access credential stays in memory.
Compatibility builds that require an auth file receive a private access-only
file under `.cache/grok/runtime-auth/` for that worker's lifetime. The adapter
removes the directory after exit and reclaims directories of exited owners.
Explicit upload and existing imports retain their project-local access snapshots.

The CLI receives a project-local Grok home. The adapter strips ambient Grok/xAI
provider overrides and API keys, then requests the ACP cached-token method.
For an expired or rejected source, sign in again through the official CLI and
retry. Uploaded snapshots need a new upload. There is no account refresh or
automatic fallback to metered API keys.

Account readiness verifies the cached-token handshake without a model prompt.
Each chat run owns its stdio child and supplies the application's existing MCP
registration to that session. Model text, native image input, tool updates and a
native conversation ID use the app's existing chat contract. Resume loads that
exact conversation and suppresses native history replay in the current turn.
No extra listening port or persistent shared Grok daemon is started. Stop
cancels the selected turn and waits for its owned process tree to exit. An
unconfirmed stop retains the active slot for retry.
