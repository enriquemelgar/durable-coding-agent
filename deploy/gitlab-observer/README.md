# GitLab scheduled polling observer

This template runs the SDET watcher as a one-shot GitLab scheduled pipeline. It observes other GitLab projects, retrieves completed pipeline evidence, and sends failures through the existing Pi Durable triage and repair workflow.

## Setup

1. Create a dedicated GitLab project for the observer.
2. Copy the repository source and `deploy/gitlab-observer/.gitlab-ci.yml` into that project, or adapt the template to your repository layout.
3. Create a protected, masked `GITLAB_API_TOKEN` with read access to the observed projects.
4. Create a protected, masked `PI_PROVIDER` credential for the model used by triage/repair. For unattended jobs, prefer a service/API credential or Radius key instead of an interactive OAuth flow.
5. Add `OBSERVED_GITLAB_PROJECTS` as a protected variable mapping GitLab project paths to clone URLs:

```json
{
  "group/api": "https://gitlab.example.com/group/api.git",
  "group/web": "https://gitlab.example.com/group/web.git"
}
```

6. Configure a pipeline schedule every 10 minutes.
7. Use a dedicated runner or persistent cache/volume for `.pi` state. For production, move state to durable object storage or a database rather than relying only on CI cache.

The job uses the token through an HTTP header for cloning and never places the token in a clone URL.

## What the scheduled job does

- Clones or refreshes the observed projects.
- Runs `pnpm run watcher:once`.
- Polls completed GitLab pipelines using `GITLAB_API_TOKEN`.
- Persists cursors and event IDs in each observed project's `.pi/polling-state.json`.
- Downloads supported artifacts when configured.
- Runs bounded Pi Durable triage.
- Creates an isolated test repair and merge request only when the configured repair policy and approval flow allow it.

The job needs no webhook, tunnel, public IP, or always-on workstation.

## Security recommendations

- Keep the observer project private.
- Use a read-only token for observation and a separate write token for approved merge requests.
- Protect and mask all CI variables.
- Restrict `repair.allowedPaths` to test directories.
- Use a dedicated runner for sensitive repositories.
- Do not allow the observer job to merge or deploy.
- Retain only bounded logs and artifacts.
- Add concurrency control so scheduled jobs cannot overlap.
