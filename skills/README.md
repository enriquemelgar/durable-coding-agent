# Reusable harness skills

These skills describe the operating procedures expected from a durable SDET coding agent. They are intentionally provider-agnostic and can be copied into another harness project.

## Skills

- `harness-bootstrap`: create and configure a new Pi Durable harness
- `sdet-pipeline-triage`: investigate normalized CI pipeline failures
- `ci-provider-adapter`: add GitLab, GitHub, Jenkins, or another CI provider
- `test-and-verify`: validate changes before reporting success
- `security-review`: protect credentials, webhook endpoints, and project state
- `test-case-generation`: create grounded Jira-to-Zephyr test cases without invented behavior
- `dashboard`: provide project-isolated statistics and a concise expandable agent chat UI
- `test-repair`: safely repair failed tests in isolated worktrees with approval-gated PR creation
- `provider-auth`: configure OpenAI Codex, Anthropic, and Radius authentication safely

A new harness should load these documents into its system instructions or expose them through a project-context extension.
