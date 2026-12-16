# Durable SDET Coding Agent

A provider-agnostic SDET harness using Pi Durable. It keeps coding-agent conversations durable per project and receives normalized CI pipeline events from GitLab, GitHub, or Jenkins.

## Configure local secrets

Copy the template and fill in your local credentials:

```bash
cp .env.example .env
```

Both the agent and CI watcher load `.env` automatically. `.env` is ignored by Git and must never be committed.

For production, configure the same variables through your deployment platform's secret manager instead of uploading `.env`.

## Chat provider sign-in

Select the provider with `PI_PROVIDER`:

```env
PI_PROVIDER=openai-codex
PI_MODEL=gpt-5.6-luna
```

Supported subscription/OAuth providers:

```env
# ChatGPT Plus/Pro through Codex OAuth
PI_PROVIDER=openai-codex

# Anthropic Claude subscription OAuth
PI_PROVIDER=anthropic
PI_MODEL=claude-sonnet-4-5

# Radius OAuth or API-key provider
PI_PROVIDER=radius
PI_MODEL=<model-from-your-radius-catalog>
RADIUS_GATEWAY=https://radius.earendil.com
```

Start the agent or dashboard and complete the browser/device login when prompted. Provider credentials are held by the running process; use a secret manager or persistent credential store for unattended deployments.

## Run the agent

```bash
pnpm run typecheck
pnpm run agent /path/to/project "Investigate the latest test failure"
```

Each target project stores private runtime state in:

```text
/path/to/project/.pi/agent.sqlite
```

## Run the CI watcher

```bash
PORT=8787 \
PI_AGENT_WEBHOOK_URL=http://localhost:9000/events \
pnpm run watcher
```

Webhook endpoints:

- `POST /webhooks/gitlab`
- `POST /webhooks/github`
- `POST /webhooks/jenkins`

## Reuse the skills

The reusable operating procedures are in `skills/`. Copy `AGENTS.md` and the relevant skill directories into a new harness project. The skills cover bootstrap, SDET triage, provider adapters, validation, and security.

## Project layout

```text
apps/agent              Pi Durable coding agent
apps/ci-watcher         CI webhook service
packages/ci-core        Provider-neutral CI contracts and deduplication
packages/ci-providers   GitLab, GitHub, and Jenkins adapters
skills/                 Reusable agent operating procedures
```

GitHub webhooks use HMAC verification with shared or per-repository secrets; see `skills/security-review/SKILL.md`.

## Web dashboard

The project includes a local Nord dark-theme dashboard for failure statistics and the latest Pi Durable conversation entries.

### Add a new project

1. Clone the project on the same machine as the dashboard and CI watcher:

```bash
git clone https://github.com/org/project.git /path/to/project
```

2. Add its absolute path to `PI_PROJECTS` as a comma-separated entry:

```env
PI_PROJECTS=/path/to/project-a,/path/to/project-b,/path/to/project
```

3. If GitHub pipeline ingestion is enabled, map the repository to the local checkout:

```env
GITHUB_PROJECT_PATHS={"org/project":"/path/to/project"}
GITLAB_PROJECT_PATHS={"group/project":"/path/to/project"}
CI_PROJECT_PATHS={"github:org/project":"/path/to/project","gitlab:group/project":"/path/to/project"}
CI_POLL_ENABLED=true
CI_POLL_INTERVAL_MS=300000
GITLAB_API_TOKEN=read-only-token
```

4. Add a repository-specific webhook secret. The same secret must be configured in GitHub Settings → Webhooks:

```env
GITHUB_WEBHOOK_SECRETS={"org/project":"a-long-random-secret"}
```

5. Ensure `GITHUB_TOKEN` can read Actions artifacts. For repair PRs it also needs repository contents and pull-request write access.

6. Configure the repository webhook to send GitHub `Workflow runs`, `Check suites`, and `Pull requests` events, or GitLab `Pipeline` events, to the watcher:

```text
POST https://your-public-host/webhooks/github
```

7. Restart the dashboard and watcher. The new project receives its own `.pi` state automatically:

```text
/path/to/project/.pi/agent.sqlite
/path/to/project/.pi/ci-history.jsonl
/path/to/project/.pi/repair-history.jsonl
```

The browser project selector will show the new project. Keep each project path unique; never share `.pi/agent.sqlite` between projects. The durable domain event ledger is stored in `.pi/domain.jsonl` and links requirements, test cases, automation tasks, executions, failures, repairs, and pull requests. Configure quality gates in `.pi/project.yml` with `repair.maxFailureRate` and `repair.maxFlakyTests`; the dashboard reports PASS or BLOCK. Jira retrieval, Zephyr publishing, coverage planning, CI execution, repair creation, and GitHub pull-request events append to this shared model. GitHub check-suite webhooks update pull-request check status, and duplicate domain events are ignored by their stable type/id key.
Configure one or more projects:

```env
PI_PROJECTS=/path/to/project-a,/path/to/project-b
DASHBOARD_PORT=3000
# Optional API authentication token
DASHBOARD_TOKEN=
```

Run the integration and security checks with:

```bash
pnpm test
```

Start it:

```bash
pnpm run dashboard
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The dashboard is bound to localhost by default and does not expose project paths publicly. Use the **Sign in** button to authenticate with OpenAI ChatGPT Pro, Claude Pro/Max, or a Radius subscription. OAuth opens in a browser popup and any provider prompts are completed in the dashboard dialog. Credentials remain in the local Pi credential store; the selected provider is used for subsequent chat requests.

The menu separates flaky-test intelligence, Zephyr test-creation analytics by folder, agent chat, and test repair progress. Project state is read from `.pi/ci-history.jsonl`, `.pi/test-creation-history.jsonl`, `.pi/coverage-history.jsonl`, `.pi/repair-history.jsonl`, and `.pi/agent.sqlite`.

Failed-test repairs use isolated Git worktrees under `.pi/repair-worktrees/`. The source checkout is never used as the repair agent's working directory. Repairs move through triage, analysis, applying fix, running tests, review, and awaiting approval. Pull requests are only created after explicit approval.

## Playwright failure analysis

The failure analyzer supports Playwright JSON reports, Cypress/JUnit reports, Ansible output, Bruno API output, REST Assured reports, Locust output, JMeter JTL/log output, and plain logs. The dashboard provides a test-type filter for these sources. GitHub workflow artifacts can be ingested automatically, and failed pipeline events can create approval-gated isolated repair runs. It fingerprints normalized errors, stores bounded evidence, calculates failure percentages, and marks a test flaky when both failed and passed executions are observed.

History is stored locally in `.pi/ci-history.jsonl` and retained for 14 days by default. Configure up to 31 days:

```bash
CI_HISTORY_RETENTION_DAYS=14
```

Analyze a downloaded artifact or log:

```bash
pnpm run analyze ./playwright-report.json --source playwright-json \\
  --provider gitlab --project 123 --pipeline 456 \\
  --project-root /path/to/project
```

The stored evidence is limited to 12 KB per record. Keep the original artifact URL and provider metadata with the pipeline event when wiring GitLab/GitHub artifact downloads.

## Jira to Zephyr test cases

Configure the integration:

```env
JIRA_BASE_URL=https://your-company.atlassian.net
JIRA_EMAIL=you@example.com
JIRA_API_TOKEN=...
# Optional custom Jira field, for example customfield_10042
JIRA_ACCEPTANCE_CRITERIA_FIELD=customfield_10042
ZEPHYR_BASE_URL=https://api.zephyrscale.smartbear.com/v2
ZEPHYR_API_TOKEN=...
ZEPHYR_PROJECT_KEY=APP
```

Run an explicit request:

```bash
pnpm run agent /path/to/project "Create Zephyr test cases from Jira APP-123"
```

The agent must first read Jira through `get_jira_requirement`. Publishing is rejected unless:

- Jira has explicit acceptance criteria
- Every test step has an exact evidence quote
- The evidence exists in Jira, the repository, or approved UI evidence
- UI actions have repository/UI evidence rather than assumptions
- The external ID is not already present in Zephyr

Use `TEST_EVIDENCE_UI` for an approved UI evidence corpus when repository evidence is not sufficient. The Zephyr paths are configurable with `ZEPHYR_SEARCH_PATH` and `ZEPHYR_CREATE_PATH` because Zephyr products expose different APIs.
