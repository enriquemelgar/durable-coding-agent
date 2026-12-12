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
- `GITHUB_WEBHOOK_SECRET`
- `JENKINS_WEBHOOK_TOKEN`

The GitHub adapter currently accepts the presence of `x-hub-signature-256`; proper HMAC verification must be added before production deployment.
