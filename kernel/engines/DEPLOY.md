# Deploy and check engine adapters

Run the existing project installer and configure a scheme in its local setup page.
The owner may manually create a subscription token through the official
`claude setup-token` flow and save it in the local project. The adapter only reads
the shared typed configuration; it does not copy browser cookies, keychain entries,
global credential files or another user's account. Restart the app to load changes.

The subscription option uses the owner's own account locally through the unmodified
official SDK/CLI. Saving is not a token, billing or plan validation. Anthropic's
current account and product terms apply; this implementation is not permission
for third-party account mediation or a promise of free/unlimited usage. See the
dated sources in REFERENCES.md. API/custom endpoint schemes remain independent.

The runtime and dependencies are project-local: `.runtime/node-*` and
`kernel/node_modules/`; version pins come from the kernel package and lock. Tests
write synthetic state under `.cache/claude-tests/`. They never use real credentials
or perform a model request to a real provider. Native API compatibility tests use
a loopback synthetic server; the new subscription checks inject fake SDK queries.

Run with the project's Node:

```sh
node --test kernel/engines/test/claude.test.mjs kernel/engines/test/claude-subscription.test.mjs
```

Expired/revoked tokens need an explicit new official token and a setup save/restart.
There is no automatic refresh, credential fallback, conversation replay or rollback.
Restore known source only on an explicit request; preserve private credentials and
session history. Native Windows and real subscription acceptance are separate.

## Codex model catalog checks (2026-10-29)

Run `node --test kernel/engines/test/codex-models.test.mjs kernel/engines/test/provider-contract.test.mjs` with project-local Node. Tests use synthetic RPC responses, including pagination and explicit/API selection failures, with no account or model request. App Server remains pinned; no dependency installation or authentication migration is introduced. Runtime catalog refresh is a metadata RPC, not inference or account-entitlement verification.

## Grok Build account (2026-12-03)

Install the official CLI with the platform-specific instructions in
[Grok Build Terminal UI](https://docs.grok.com/build/overview). The normal
installer puts the binary in the user's `~/.grok/bin`; a matching CLI on PATH
is also recognized. Saplingagent starts it only when the Grok account is
configured. CLI upgrades remain under the user's control.

Sign in through `grok login`, open **Settings → Configure AI**, and select the
official Grok file or enter its custom path. A referenced file is reread before
each turn. After expiry, sign in again in the official CLI and retry. For a
manual upload, import a fresh file instead. Each Saplingagent instance keeps
its own native conversations and process ownership. Provider account limits
and plan charges apply.

Grok Build 1.0.100 on macOS requires an auth file to advertise cached ACP
account access. A referenced source still stays read-only. The running CLI
receives an access-only temporary file that is removed when it exits.

Run the synthetic tests with the project's Node. Where the official CLI is
already installed, set `SAPLING_TEST_NATIVE_GROK=1` to run the ACP startup
and session creation checks with an isolated home and a synthetic credential. The suite issues no
real model request.

```sh
node --test kernel/engines/test/grok-acp.test.mjs
SAPLING_TEST_NATIVE_GROK=1 node --test kernel/engines/test/grok-acp.test.mjs
```
