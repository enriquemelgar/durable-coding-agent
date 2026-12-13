# SDET pipeline triage

## Goal

Investigate a normalized `PipelineEvent` and produce a reproducible diagnosis and safe remediation.

## Procedure

1. Confirm provider, project, pipeline, branch, commit SHA, event timestamp, and test type (Playwright, Cypress, Ansible, Bruno, REST Assured, Locust, or JMeter).
2. Retrieve the pipeline and job logs through the CI provider adapter.
3. Identify the first meaningful failure, not merely downstream failures.
4. Reproduce the failure locally when possible.
5. Inspect the smallest relevant code and test surface.
6. Make a focused change only when the root cause is understood.
7. Run the narrowest relevant test first, then the broader suite.
8. Record the parsed failure fingerprint, historical failure percentage, flaky status, and bounded evidence before reporting.
9. Report diagnosis, files changed, commands run, and remaining uncertainty.

## Safety

- Never rerun or cancel a pipeline without an explicit user or policy permission.
- Never expose CI tokens in model output, logs, artifacts, or commits.
- Do not modify production configuration as part of ordinary failure triage.
- Use `pipeline:<provider>:<event-id>` as the durable request identity.
- Store bounded evidence and statistics under the selected project's `.pi` directory.
- Retain history for 14 days by default, never more than 31 days.
- Surface failure fingerprints and agent progress in the dashboard.
