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
- `GITHUB_TOKEN` — token with Actions read access, used to download `playwright-report` artifacts
- `JENKINS_WEBHOOK_TOKEN`

GitHub signatures are verified with the matching repository secret. Use repository-specific secrets when projects are managed independently; use the shared secret when one webhook policy is sufficient.
