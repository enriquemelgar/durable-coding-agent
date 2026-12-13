# Harness bootstrap

## Goal

Create a minimal, durable Pi coding agent that can be reproduced in another repository.

## Required steps

1. Create a Node.js TypeScript project using `pnpm`.
2. Install `@earendil-works/chord`, `@earendil-works/pi-ai`, and `@earendil-works/pi-durable`.
3. Configure `tsconfig.json` with NodeNext modules and strict checking.
4. Configure a selectable Pi AI provider through `PI_PROVIDER`: `openai-codex`, `anthropic`, or `radius`. Prefer OAuth for subscriptions; never assume an API key exists.
5. Install `CodingTools` from `@earendil-works/pi-durable/tools`.
6. Use `NodeExecutionEnv` for repository-local file and shell operations.
7. Store each project's durable conversation under `<project>/.pi/agent.sqlite`.
8. Resume the harness before accepting new work.
9. Use stable `requestId` values for retries and webhook deliveries.
10. Load local credentials with `dotenv` from `.env`; use a secret manager in production.
11. Add a localhost-only dashboard when users need statistics and conversation access.
12. Define `.pi/project.yml` for each target with the test command, report format, and repair allowed paths; validate it before execution.
12. Keep runtime state, credentials, and logs out of Git.

## Acceptance checks

- `pnpm run typecheck` passes.
- The agent can read, edit, and test a sample repository.
- Killing the process during a run and restarting resumes the run.
- A second project gets an independent SQLite state file.
- The dashboard project allowlist selects the correct database and working directory.
- Conversation tool steps are collapsed while final answers remain visible.
