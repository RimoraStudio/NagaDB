# Security Policy

## Reporting a vulnerability

Do **not** open a public issue for security vulnerabilities.

Report privately to **security@rimora.studio** (or via GitHub private
vulnerability reporting, if enabled). Include:

- Affected version/commit and edition (`cloud` or `community`)
- Reproduction steps or proof of concept
- Potential impact (auth bypass, cross-tenant access, credential disclosure, RCE, etc.)

We aim to acknowledge within 72 hours and ship a fix or mitigation guidance
as quickly as the severity warrants.

## Scope notes

- NagaDB executes database CLIs (`pg_dump`, `mysqldump`) and SSH commands —
  issues involving argument injection, credential leakage in logs, or
  command escalation are in scope and taken seriously.
- Cross-tenant isolation bugs (org A reaching org B's resources) are the
  highest-severity class.
- Stored credentials are AES-256-GCM at rest; anything recovering plaintext
  keys or creds is critical.

## Supported versions

Only the latest `main` release is supported. Pin your deployment and keep
the image updated.
