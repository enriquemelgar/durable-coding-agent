# Dashboard and conversation UI

## Goal

Provide a local Nord dark-theme web dashboard for multi-project SDET work without exposing project data publicly.

## Required architecture

- Bind the dashboard API to `127.0.0.1` by default.
- Configure projects through `PI_PROJECTS` as a comma-separated allowlist.
- Never accept arbitrary project paths from the browser.
- Read each project's state only from its own `.pi` directory:
  - `.pi/agent.sqlite`
  - `.pi/ci-history.jsonl`
  - `.pi/test-creation-history.jsonl`
  - `.pi/coverage-history.jsonl`
- Keep the dashboard backend responsible for opening Pi Durable storage; the browser must not read SQLite directly.
- Adding a project requires an absolute `PI_PROJECTS` path and a separate `.pi/agent.sqlite`; never reuse another project's state file.
- GitHub projects also require a `GITHUB_PROJECT_PATHS` mapping and matching per-repository webhook secret before pipeline results can appear.
- Failure rows should expose compact error, location, and image-artifact previews, with detailed evidence available on selection.

## Views

The dashboard should provide separate views for:

1. Flaky tests and failure fingerprints.
2. Test creation statistics grouped by Zephyr folder.
3. Coverage and automation progress by unit, API, integration, E2E, or manual type.
4. Agent conversation and chat.

## Conversation rendering

- Show user prompts and final agent answers prominently.
- Collapse tool calls, tool results, and internal events by default.
- Let users expand and collapse individual steps.
- Keep raw event details available for debugging, but do not make them the primary user experience.

## Safety

- Chat requests must be routed through the selected project's durable conversation.
- Do not run two active Harness owners against the same SQLite database.
- Require local OAuth or configured provider credentials before enabling chat.
- Add authentication before binding the dashboard to a non-local interface.
- If `DASHBOARD_TOKEN` is configured, require a Bearer token for every API request.
- Audit chat requests and repair approvals in the selected project's `.pi/audit.jsonl`.
