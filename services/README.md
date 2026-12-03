# Saplingagent service index

Start with the [local development guide](../docs/development-guide.html). It explains where to make an edit, which contract to read and how to verify the result. Service source lives in the directories below.

| Module | Service overview | Contract | Deployment | Responsibility |
| --- | --- | --- | --- | --- |
| App frontend | [Overview](../front/SERVICE.md) | [Contract](../front/CONTRACT.md) | [Run and deploy](../front/DEPLOY.md) | Pages, layout, chat controls and the rendered-page bridge |
| Chat Agent | [Overview](../backend/agent-runtime/SERVICE.md) | [Contract](../backend/agent-runtime/CONTRACT.md) | [Run and deploy](../backend/agent-runtime/DEPLOY.md) | Browser chat API, SSE, engines, session handoff and cancellation |
| Workspace | [Overview](../backend/workspace/SERVICE.md) | [Contract](../backend/workspace/CONTRACT.md) | [Run and deploy](../backend/workspace/DEPLOY.md) | Session, attachment, preference and request storage |
| App builder | [Overview](../backend/app-builder/SERVICE.md) | [Contract](../backend/app-builder/CONTRACT.md) | [Run and deploy](../backend/app-builder/DEPLOY.md) | File and command operations, change records and the page broker |
| Application MCP | [Overview](../backend/mcp-runtime/SERVICE.md) | [Contract](../backend/mcp-runtime/CONTRACT.md) | [Run and deploy](../backend/mcp-runtime/DEPLOY.md) | Built-in engine tools and project Skills over stdio |
| Service manager | [Overview](../kernel/services/runtime-manager/SERVICE.md) | [Contract](../kernel/services/runtime-manager/CONTRACT.md) | [Run and deploy](../kernel/services/runtime-manager/DEPLOY.md) | Managed launch, health checks, ports, restart and shutdown |
| AI configuration | [Overview](../kernel/services/ai-config/SERVICE.md) | [Contract](../kernel/services/ai-config/CONTRACT.md) | [Run and deploy](../kernel/services/ai-config/DEPLOY.md) | Account and provider configuration for the separate setup page |
| Engine adapters | [Overview](../kernel/engines/SERVICE.md) | [Contract](../kernel/engines/CONTRACT.md) | [Run and deploy](../kernel/engines/DEPLOY.md) | Codex, Claude Agent, OpenCode and Grok Build adapters |
| Setup lifecycle | [Overview](../kernel/configuration/SERVICE.md) | [Contract](../kernel/configuration/CONTRACT.md) | [Run and deploy](../kernel/configuration/DEPLOY.md) | Independent setup process, folder moves and launcher handoff |
| Native launcher | [Overview](../kernel/launcher/SERVICE.md) | [Contract](../kernel/launcher/CONTRACT.md) | [Run and deploy](../kernel/launcher/DEPLOY.md) | Local dependency preparation, native launcher build and startup |
| External MCP access | [Overview](../kernel/services/mcp-access/SERVICE.md) | [Contract](../kernel/services/mcp-access/CONTRACT.md) | [Run and deploy](../kernel/services/mcp-access/DEPLOY.md) | Local stdio tools for external AI clients |

## Application extension and platform tooling

- Put business UI in [front/features/](../front/features/README.md) and mount it from [front/App.tsx](../front/App.tsx). Place independent Node services in `backend/<service>/`. Use [service startup](../docs/project-services.html) for discovery, `config/services.json`, readiness and port mapping.
- Find project workflows in [.agents/skills/](../.agents/skills/) and the account-setup UI in [kernel/ui/setup/](../kernel/ui/setup/README.md).
- See the [kernel contract](../kernel/CONTRACT.md) for source ownership and recovery, and the [tooling contract](../kernel/tooling/CONTRACT.md) for local or shared platform dependencies.
- When editing an interface, keep the module contract in sync with the [API reference](../docs/api-interfaces.html). For current project status and recovery, use the [runtime guide](../docs/project-status.html).
