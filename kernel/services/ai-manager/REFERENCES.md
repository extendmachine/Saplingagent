# AI account manager references

## ChatGPT plan authorization

- [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) defines dynamic registration, loopback callback, PKCE, state, nonce, verified identity and plan-usage scopes. The manager uses its own issued client ID for each ChatGPT registration.
- [OpenAI authorization discovery](https://auth.openai.com/.well-known/openid-configuration) publishes the issuer, authorization and token URLs, public signing keys and RS256 signature algorithm used by the manager.
- [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) and [token reference](https://developers.openai.com/siwc/token-sharing-open-source/token-reference) define renewable grants and serialized rotation. [Errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery) distinguishes unusable tokens from temporary failures.
- [Codex App Server](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server) documents the Responses provider for access tokens authorized for plan usage. [Codex CLI authentication](https://learn.chatgpt.com/docs/auth#credential-storage) describes the different native `auth.json` store. Local discovery can detect that store, while shared renewable access uses the manager's own official grant.

## Grok Build and Claude API

- [Grok Build authentication](https://docs.grok.com/build/enterprise#authentication) describes the CLI's official renewal. Discovery uses the supported official credential document and retains only its scoped access entry. The CLI retains the original renewable grant.
- [Claude Code authentication](https://code.claude.com/docs/en/authentication) documents provider API keys. [Anthropic authentication and credential use](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use) describes the separate rules for subscription credentials. Shared discovery reads explicit API settings only.
- [Claude model IDs](https://platform.claude.com/docs/en/models/overview) documents official API model identifiers. Automatic discovery uses the configured model or the Sonnet 4.6 API ID for the official Claude API. Custom API origins require a model in their configuration.

Provider tests use a local synthetic OAuth callback, generated signing keys, synthetic tokens and fixture credential documents. Actual authorization, validity and model access require the account owner's provider session.
