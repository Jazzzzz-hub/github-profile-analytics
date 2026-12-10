# Changelog

## 1.0.0 — Stable release preparation
- Promote the release candidate runtime without functional or schema changes; update version metadata.
- Record live staging evidence and known limitations; add offline reading/login budget regression coverage.
- Release approval remains subject to the gates in `docs/RELEASE_VALIDATION.md`.

## 1.0.0-rc.1 — Release candidate
- Versioned candidate of the 0.9.1 hardened runtime; no schema or security-policy changes.
- Add isolated installation and live verification instructions. Stable release remains gated on staging results.

## 0.9.1 — Security hardening (pre-release)
- Bind session credentials to both the signing secret and admin password; existing cookies require a new login.
- Guard administrative write batches against sessions revoked before execution; validate routes, form media types and duplicate fields.
- Reject placeholder or invalid-length credentials; use a single query for basic statistics.
- Expand offline regression tests for administrative writes, revocation, credential rotation, expiry and escaping.
- No schema changes; shared API budgets and other documented limitations remain.

## 0.9.0 — Pre-release
- Add installation, API, architecture and security documentation; Wrangler template, Node test suite and CI workflow.
- Update application version; no new schema or intended runtime behavior changes.

## Earlier development milestones
- 0.8.1: sidebar navigation, session details, refined analytics.
- 0.8.0: dashboard redesign, profile/audit search and security budgets.
- 0.7.0: shared API rate limits and security headers.
- 0.6.4: searchable statistics reset panel.
- 0.6.3: total mode, reset and session revocation.
- 0.6.2: profile management and audit viewer.
- 0.6.1: login origin/referrer policy fix.
- 0.6.0: authentication and security schema.
- 0.5.1: badge label presets.
- 0.5.0: historical analytics and dashboard.
- 0.4.0: live counting SVG.
- 0.3.1: cooldown consistency and endpoint diagnostics.
- 0.2.0: SVG badges.
- 0.1.0: core counter.
