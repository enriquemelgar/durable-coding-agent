# Chat provider authentication

## Supported providers

Configure `PI_PROVIDER` explicitly:

- `openai-codex` for ChatGPT Plus/Pro Codex OAuth
- `anthropic` for Claude subscription OAuth
- `radius` for Radius OAuth or `RADIUS_API_KEY`

Set `PI_MODEL` to a model available to that provider. Radius models must come from the organization's Radius catalog.

## Procedure

1. Load provider configuration from `.env` locally or a deployment secret manager.
2. Install only the selected provider in the process.
3. Resolve existing credentials before prompting for login.
4. If credentials are missing, run the provider-owned OAuth flow.
5. Never accept a provider ID from an unauthenticated browser request.
6. Never copy browser cookies or session tokens into configuration.
7. Keep credentials out of Git, SQLite, prompts, logs, and artifacts.

The local dashboard provides a provider allowlist in its Sign in dialog for OpenAI ChatGPT Pro, Claude Pro/Max, and Radius subscriptions. OAuth opens in a browser popup and provider prompts are returned to the local dialog. Production deployments should use a persistent credential store or secret manager and must authenticate the dashboard before exposing chat.
