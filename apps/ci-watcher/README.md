# CI watcher

Receives provider webhooks and normalizes them into `PipelineEvent` values. Set `PI_AGENT_WEBHOOK_URL` to forward events to a Pi Durable service.

## Run

```bash
pnpm run watcher
```

The server listens on port `8787` by default.

Webhook endpoints:

- `POST /webhooks/gitlab`
- `POST /webhooks/github`
- `POST /webhooks/jenkins`

Environment variables:

- `PORT`
- `PI_AGENT_WEBHOOK_URL`
- `GITLAB_WEBHOOK_TOKEN`
- `GITHUB_WEBHOOK_SECRET` — optional shared secret
- `GITHUB_WEBHOOK_SECRETS` — optional JSON map keyed by repository full name, for example `{ "org/project-a": "secret-a", "org/project-b": "secret-b" }`
- `GITHUB_PROJECT_PATHS` — optional JSON map from repository full name to local project path
- `GITLAB_PROJECT_PATHS` — optional JSON map from GitLab `path_with_namespace` (or project ID) to local project path
- `CI_PROJECT_PATHS` — optional provider-neutral JSON map; keys may be `github:org/repo`, `gitlab:group/project`, or the provider project ID
- `GITHUB_TOKEN` — token with Actions read access, used to download `playwright-report` artifacts
- `JENKINS_WEBHOOK_TOKEN`
- `CI_POLL_ENABLED` — defaults to `true`; set to `false` to disable API polling
- `CI_POLL_INTERVAL_MS` — defaults to 300000 (5 minutes)
- `GITHUB_POLL_TOKEN` — optional fallback; `GITHUB_TOKEN` is used by default
- `GITLAB_API_TOKEN` — read-only GitLab API token for polling
- `GITLAB_API_URL` — defaults to `https://gitlab.com`
- `GITHUB_API_URL` — defaults to `https://api.github.com`

GitHub signatures are verified with the matching repository secret. Use repository-specific secrets when projects are managed independently; use the shared secret when one webhook policy is sufficient. GitLab pipeline webhooks are verified with `GITLAB_WEBHOOK_TOKEN` and resolve repositories through `GITLAB_PROJECT_PATHS` or `CI_PROJECT_PATHS`. Both providers normalize pipeline events into the same watcher contract; GitHub-only artifact ingestion remains limited to GitHub Actions artifacts.

Polling is enabled by default and requires no webhook or tunnel. It uses the configured GitHub/GitLab API token, persists cursors and processed event IDs under each project's `.pi/polling-state.json`, scans recent completed pipelines on startup, and retries on the next interval when artifacts are not yet available. Configure repository mappings even when using polling.
