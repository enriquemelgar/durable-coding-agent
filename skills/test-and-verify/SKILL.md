# Test and verify

## Goal

Never report a coding or CI remediation as complete without evidence.

## Required validation

1. Run `pnpm run typecheck`.
2. Run focused tests for the changed package.
3. Run the full test suite when the change crosses package boundaries.
4. Exercise webhook parsing and representative parsers for Playwright, Cypress, Ansible, Bruno, REST Assured, Locust, and JMeter evidence.
5. Verify dashboard failure previews show the error, source line, and permitted image artifacts without exposing files outside the configured project.
5. Confirm duplicate events do not create duplicate durable submissions.
6. Confirm the agent working directory is the intended project.
7. Report failed or skipped checks explicitly.

## Failure handling

If validation fails, preserve the failure details, fix the root cause, and rerun the failed command. Do not hide failures by weakening compiler settings or deleting tests.
