# Codex conversation relocation references

Task: TASK-20261019-020. Checked2026-10-19 by Codex. No account or model request was
used for documentation/protocol verification.

| Information | Official source | Purpose and access | Applicable version |
| --- | --- | --- | --- |
| App Server threads and resume | https://learn.chatgpt.com/docs/app-server | Public OpenAI documentation; confirms thread-ID resume, experimental opt-in and effective per-thread configuration. No login required to read. | This row records the original 0.146.1 check. |
| Exact native resume path field | `codex app-server generate-json-schema --experimental --out DIR`, generated `v2/ThreadResumeParams.json` | Official pinned local executable. `path` is marked unstable; a nonempty path overrides threadId for a nonrunning thread, requiring independent ID checks. Generation needs no account or model request. Generated files are verification cache, not shipped source. | codex-cli0.146.1 |

The public documentation does not promise a stable project-directory relocation
or SQLite-editing API. Compatibility therefore uses native resume and verifies the
result. The isolated native test establishes path persistence for the pinned
version without modifying the database or historical JSONL itself. Update this
test and compatibility review before changing the Codex dependency version.

## Personal Claude subscription token (TASK-20261022-004)

Checked 2026-10-22 by Codex. These public documents were read without an account;
using a subscription token requires the account owner's official browser approval.
The implementation retains Agent SDK 0.3.296 / Claude Code 2.1.296, whose installed
type/source metadata was inspected. Authentication compatibility and permission to
offer a product are distinct. No actual subscription or model request was tested.

| Source | Verified purpose and scope |
| --- | --- |
| [Claude Code authentication](https://code.claude.com/docs/en/authentication#generate-a-long-lived-token) | `claude setup-token` prints a long-lived token for CLAUDE_CODE_OAUTH_TOKEN after the official authorization flow. It authenticates a Pro/Max/Team/Enterprise subscription, supports model requests and local MCP, not Remote Control or claude.ai connectors. API keys take precedence if also supplied. Bare mode ignores this OAuth variable. |
| [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview) | SDK wraps the official binary. The product guidance requires prior approval before third-party developers offer claude.ai login or subscription limits through their products. |
| [Use the SDK with your Claude plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) | The October 7, 2026 update says Agent SDK, `claude -p` and third-party app usage can still draw from subscription limits. This describes current usage, not blanket product approval. |
| [Account authentication conditions](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account) | Products for others should use API/cloud authentication. Anthropic may allow certain third-party tools and charge usage credits; users remain responsible for applicable charges. |
| [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use) | Distinguishes end-user use of the unmodified binary from third-party account/token mediation and routing on behalf of others. It is not an authorization granted to this project. |

The owner-requested option is local personal configuration on main. It does not
automate a claude.ai login, patch the official binary, spoof a client identity,
share accounts, route traffic for other users or assert free/unlimited usage.
Future distribution should review the current conditions independently. Token
values remain outside documentation and Git; the adapter receives them only from
the project's shared private configuration contract.

## Codex account model selection (TASK-20261029-003)

Checked2026-10-29 by Codex using the public [App Server documentation](https://learn.chatgpt.com/docs/app-server), plus the existing pinned0.146.1 local JSON schemas. No login is required for the documentation; schema inspection uses no model request. `ModelListParams.cursor` / `ModelListResponse.nextCursor` paginate the catalog; `ThreadStartResponse.model` and `ThreadResumeResponse.model` report native model selection. `ModelReroutedNotification` binds `threadId`, `turnId`, `fromModel`, `toModel` and `reason`. TurnStartResponse has no authoritative model field. Account/model access still needs actual provider acceptance; catalog membership alone is insufficient.

## Codex CLI 0.171.0 (2026-11-23)

TASK-20261123-001. [OpenAI release notes](https://github.com/openai/codex/releases/tag/rust-v0.171.0) document the GPT-6.2 catalog, and the [App Server model interface](https://learn.chatgpt.com/docs/app-server#list-models-modellist) documents client and account availability. The [official npm package](https://registry.npmjs.org/@openai/codex/0.171.0) lists the native targets. These sources are public. The local macOS ARM64 tests used the pinned executable, isolated synthetic files and a loopback provider. Actual account access requires user authentication.

## Grok Build terminal account and ACP (TASK-20261203-002)

| Source | Publisher | Purpose | Access | Version | Checked |
| --- | --- | --- | --- | --- | --- |
| [Terminal UI and installation](https://docs.grok.com/build/overview) | SpaceXAI | Official platform installers and sign-in entry points | Public docs, use requires an eligible account | Grok Build CLI | 2026-12-03 |
| [Headless and scripting](https://docs.grok.com/build/cli/headless-scripting#acp) | SpaceXAI | ACP stdio, cached authorization, streamed updates and final-frame drain | Public docs | ACP v1 | 2026-12-03 |
| [Native agent guide](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/15-agent-mode.md) | SpaceXAI | Per-process stdio agent, session configuration and MCP | Public docs | Grok Build CLI | 2026-12-03 |
| [Authentication storage](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-login/src/storage.rs) and [auth type](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-login/src/model.rs) | SpaceXAI | Private account cache format, scope and single-use refresh-token coordination | Public code | Grok Build CLI | 2026-12-03 |
| [Inline GrokAuth and disk fallback](https://github.com/xai-org/grok-build/blob/2bdd1d6a6369de0e8c68132ea4539e9abd9e14a8/crates/codegen/xai-grok-login/src/manager.rs#L341-L358) | SpaceXAI | In-memory `GROK_AUTH` shape and separate native auth path | Public code | source 2bdd1d6 | 2026-12-04 |
| [ACP session setup](https://agentclientprotocol.com/protocol/v1/session-setup) and [prompt lifecycle](https://agentclientprotocol.com/protocol/v1/prompt-turn) | Agent Client Protocol | Native session continuation, message stream, tool updates and cancellation | Public spec | ACP v1 | 2026-12-03 |
| [Grok Build plans and usage](https://docs.grok.com/build/agents-window/models-and-pricing) | SpaceXAI | Account usage pools and plan-dependent charges | Public docs, account dashboard requires login | Grok Build | 2026-12-03 |

The local macOS ARM64 binary 1.0.100 accepts the synthetic scoped
access-only cache and opens a native session through ACP. The test uses an
isolated home and makes no model requests. Real inference and account
entitlements require a user test.


TASK-20261204-003 checked both authentication paths with synthetic values. The
installed macOS ARM64 CLI 1.0.100 receives the inline environment but does not
advertise cached ACP account access without a file. Its per-worker access-only
file path passed the native startup check. The inline branch passed a compatible
ACP fixture. Unified 2.x, live account access and model inference were not tested.
