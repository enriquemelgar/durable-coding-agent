# Safe test repair workflow

## Goal

Diagnose and fix a failing test without modifying the source checkout directly.

## Required phases

1. `triage`: identify the failed test, pipeline, commit, and evidence. A failed GitHub `workflow_run` may start this automatically; duplicate deliveries must be ignored.
2. `analysis`: inspect logs, artifacts, source, and reproduce the failure. Only enter analysis after an isolated worktree exists.
3. `applying_fix`: edit only an isolated Git worktree created from the failed commit.
4. `running_tests`: run the narrowest test first, then relevant suites.
5. `review`: summarize the diff, evidence, risk, and test results.
6. `awaiting_approval`: stop and wait for explicit user approval.
7. `pr_created`: only after approval, create a branch commit and pull request.

## Non-negotiable safety rules

- Never use the source checkout as the agent working directory for a repair.
- Never update the application source checkout directly.
- Create `.pi/repair-worktrees/<repair-id>` from the failed commit.
- Do not push or create a pull request before approval.
- Do not treat a passing local test as proof that an unverified fix is correct.
- Keep the original pipeline evidence and bounded logs attached to the repair record.
- GitHub Actions artifacts may be downloaded with an Actions read token and mapped through `GITHUB_PROJECT_PATHS`.
- Automatic failure detection may start triage/analysis, but branch pushes and pull-request creation remain approval-gated.
- Use an atomic per-pipeline claim to prevent concurrent duplicate repairs; reruns must include the provider attempt in their repair identity.
- Quality-gate failures must block approval until verification is successful.
