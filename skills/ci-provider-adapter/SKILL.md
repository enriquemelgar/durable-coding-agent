# CI provider adapter

## Goal

Add a CI integration without coupling the agent to a specific provider.

## Contract

Implement the `CiProvider` interface from `packages/ci-core/src/types.ts`:

- `name`
- `verifyWebhook(headers, body)`
- `parseWebhook(headers, body)`

Adapters must emit the common `PipelineEvent` shape. Provider-specific payloads belong in `raw`, not in the core contract.

## Procedure

1. Identify the provider webhook event and signature scheme.
2. Implement constant-time signature or token verification.
3. Parse only events relevant to pipeline status changes.
4. Construct a stable, deterministic event ID.
5. Map provider statuses to `created`, `running`, `passed`, `failed`, `canceled`, or `unknown`.
6. Add fixtures for accepted, rejected, malformed, duplicate, and irrelevant events.
7. Register the adapter in the watcher application.
8. Document required secrets and webhook configuration.
9. For GitHub, support per-repository HMAC secrets, Actions artifact download, project-path mapping, pipeline-to-repair triggering, and pull-request lifecycle events without duplicating webhook deliveries.

## Production requirements

The adapter must reject invalid signatures, bound request size, avoid logging secrets, and tolerate duplicate delivery.
