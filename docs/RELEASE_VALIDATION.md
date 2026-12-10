# Release validation — 1.0.0 preparation

## Scope
The supplied 1.0.0-rc.1 archive was inspected locally on 2026-12-10. The 1.0.0 build changes runtime version text only, and adds tests and documentation. No production requests, credentials, database changes, or deployments were performed by the reviewer. Live evidence below is maintainer-provided; deployed source and repository commit identity have not independently been verified.

## Live staging evidence
- Separate Worker and D1 binding, all seven application tables and four explicit indexes, empty profiles table, health and authenticated admin verified.
- Sequential counting: five total-mode increments; one accepted and four suppressed in cooldown mode.
- Ten PowerShell jobs per mode: ten accepted in total mode; one accepted and nine suppressed in cooldown mode. Final aggregates matched. This is single-client overlapping traffic, not a distributed stress test.
- Counting minute exhaustion/recovery functionally passed. Daily budget exhaustion returned HTTP 429; simulated expiration renewed the budget. Simulated budgets are not actual traffic counts.
- Five failed attempts recorded, 900-second lockout set, no active session during the recorded blocked period; simulated expiry, new login and failure cleanup verified. Explicit correct-password HTTP rejection during live lockout was not conclusively captured.
- Four sessions reduced to one; current session preserved, one revoked browser returned to login; audit reports three removed.
- Inactivity and absolute expiry states verified by SQL simulation, but live access rejection not conclusively captured. Logout audit present; live replay rejection not explicitly captured.
- Invalid-password page and duplicate-registration page eventually rendered. Earlier HTTP/3 QUIC errors remain unexplained. The password rejection screenshot and preserved statistics were reported after password rotation; old-cookie rejection and new-password success were not explicitly confirmed. Secret rotation was followed by unchanged counter aggregates; old-cookie rejection was not explicitly confirmed. Offline tests cover these mechanisms.
- Incorrect reset confirmation rejected; correct reset of gpa-rc-cooldown cleared 2 accepted and 13 suppressed requests and all cooldown records, retained 60-second configuration and audit history. gpa-rc-total retained 20 views. Both aggregate integrity checks passed.

## Offline checks
Run `npm run check` and `npm test` on Node 22.13+. The suite covers read-only badge behavior, counting, all three request budgets, origin/CSRF, form validation, login lockout, session expiry, credential rotation, revocation, logout, guarded mutations, reset isolation and escaping. This uses a SQLite adapter, not actual distributed D1.

## Remaining gates and accepted limitations
- Maintainer must confirm old-cookie rejection after logout, inactivity, absolute expiry, password and secret rotation, and successful fresh login. Record actual outcomes; do not mark unobserved live tests passed. If any fails, keep candidate status and investigate.
- Run GitHub Actions on the exact release commit. Verify production backup/recovery, binding and secrets; deploy only after approval. Use read-only smoke checks before publishing the tag.
- Fresh automated Wrangler installation, live reading/login budget limits, full browser/mobile and geographically distributed concurrency remain unverified. The dependency lockfile and immutable action pins remain outstanding. HTTP/3 behavior is unresolved; document it and use HTTP/1.1 as a diagnostic workaround, not an application fix.
- Shared request budgets can be exhausted by one client, potentially denying service to all clients; rejected requests still access D1. Public counts are requests, not unique visitors. See SECURITY_AUDIT.md for further limitations. Do not advertise independent security certification.
- If the maintainer cannot accept the remaining limitations or verify the essential session gates, retain the release candidate and do not publish a stable tag.

## Existing v0.9.1 deployment
No new schema or binding changes. Preserve the existing production DB and credentials, record current Worker deployment/version for rollback and obtain a recoverable database backup. Do not apply staging SQL to production. The bundled wrangler.toml has a placeholder database UUID: never deploy it unmodified. For dashboard deployment replace Worker source only. Verify root/health version, read-only stats/badge, and administrator login. Do not reset production statistics. Roll back source deployment if smoke checks fail. Preserve repository README and LICENSE; update the README version badge only after successful production verification.
