# Security review

## Required checks

- Credentials are supplied through `.env` locally or a secret manager in production.
- Provider selection is explicit and limited to configured providers; never accept arbitrary provider IDs from a browser request.
- Artifact preview endpoints must restrict paths to configured project roots and allowlisted media types.
- OAuth credentials, `.env`, `.env.*`, `auth.json`, private keys, and certificates are not committed.
- `.pi/` and SQLite files are ignored.
- Webhook requests have bounded body size.
- GitHub signatures use HMAC verification with a constant-time comparison.
- GitHub Actions tokens are used only for artifact reads unless explicit PR publishing is approved.
- GitLab and Jenkins webhook tokens are compared securely.
- Project paths are resolved and validated before creating an execution environment.
- The agent cannot write outside the selected project unless explicitly configured.
- CI logs are treated as untrusted input and are not executed as shell commands.
- Rerun, cancel, deploy, and merge operations require explicit authorization.
- Dashboard API authentication uses a configured Bearer token when the service is exposed beyond localhost.
- Quality gates must be evaluated from bounded, persisted evidence rather than browser-submitted values.

## Review output

Record findings as `severity`, `location`, `risk`, and `recommended mitigation`. Block production deployment when webhook authentication is incomplete.
