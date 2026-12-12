# Durable SDET harness instructions

This repository is a provider-agnostic SDET harness built with Pi Durable.

Before changing behavior, read the relevant skill in `skills/`:

- Harness creation: `skills/harness-bootstrap/SKILL.md`
- Pipeline failures: `skills/sdet-pipeline-triage/SKILL.md`
- CI integrations: `skills/ci-provider-adapter/SKILL.md`
- Validation: `skills/test-and-verify/SKILL.md`
- Security: `skills/security-review/SKILL.md`
- Test cases: `skills/test-case-generation/SKILL.md`
- Dashboard and chat UI: `skills/dashboard/SKILL.md`
- Safe failed-test repairs: `skills/test-repair/SKILL.md`
- Provider authentication: `skills/provider-auth/SKILL.md`

The agent must preserve project isolation: each target project has its own `.pi/agent.sqlite` state. Never commit runtime state, credentials, CI logs, or generated dependencies.

Before reporting completion, run:

```bash
pnpm run typecheck
```
