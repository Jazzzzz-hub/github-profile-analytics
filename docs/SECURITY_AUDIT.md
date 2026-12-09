# Security review and hardening — v0.9.1 (pre-release)

## Scope and method
Reviewed the Worker, migrations, configuration, installation docs and offline regression tests from the v0.9.0 release archive. This is a maintainer-oriented review, not independent penetration testing or a security certification. The deployed Worker and current repository contents were not independently compared against the archive. No production traffic, destructive operations, or secret reads were performed. The original four Node/SQLite tests passed before the changes. The expanded eleven tests passed on Node 22.16.0 after the changes. The D1 adapter uses one in-memory SQLite database and synchronous transactions; distributed D1, browser and fresh Wrangler installation were not tested.

## Remediations

| Area | Change | Verification |
| --- | --- | --- |
| Credential rotation | Derive cookie signing, session lookup and CSRF keys from both configured credentials. A new password or signing key rejects previously issued cookies while the new credentials are in use. | Offline rotation tests passed. |
| Revoked sessions | Administrative write statements now check the authenticated session row within the database transaction. The guard uses a consistent time captured after form parsing. | Offline revocation test, including simulated revocation immediately before a reset batch, passed. |
| Form parsing | Require exact URL-encoded media type (parameters allowed); reject duplicate fields and malformed/oversized login bodies. | Offline validation tests passed. |
| Route validation | Reject unknown admin routes and unsupported methods before updating session activity. | Offline route tests passed. |
| Configuration | Reject placeholder values, out-of-range lengths and non-string credentials. This does not measure secret entropy. | Offline placeholder test passed. |
| Statistics | Fetch lifetime and daily counts in one statement. | Offline read-only and counter tests passed. |
| Error logging | Avoid logging raw exceptions that could include sensitive context. | Source inspection and syntax checks. |
| Administrative safety | Test registration, duplicate names, CSRF, origin checks, settings updates, test-profile reset, audit records and revocation. | Offline tests passed. |
| Escaping and headers | Preserve HTML/SVG escaping, CSP and no-store protections; test selected untrusted strings. | Offline tests passed. |

## Deployment impact
No database schema changes and no new bindings or secrets are required. Old administrator cookies will no longer authenticate after this upgrade; sign in again. Old session rows can remain visible until cleanup. After signing in, revoke other sessions. Do not revert to previously used credentials: a previously valid cookie could be accepted again if its matching session row is still present. For credential rotation, use fresh random secrets and revoke sessions. Preserve the production DB binding, existing statistics and the existing README. The upgrade ZIP intentionally contains only changed files and the safe example configuration.

## Remaining release blockers and limitations
- Shared D1 request budgets are an availability risk: one abusive client can exhaust a scope for everyone, and rejected requests still reach D1. Consider a separate Cloudflare edge-rate-limit layer, with careful treatment of shared GitHub proxy traffic. No new limiter has been configured or claimed in this release.
- Concurrent login races, distributed D1 batches, write-queue expiry boundaries and counter concurrency require real staging tests. A write that has already committed cannot be undone by session revocation. The transaction guard uses a request timestamp, not a continuously refreshed deadline.
- Real browser tests remain necessary for CSP, form submissions, cookie flags, navigation and SVG embedding. Fresh Wrangler deployment, migrations and installed dependencies must be verified separately. GitHub Actions is not rerun until the updated files are committed.
- The administrative overview loads multiple sections per request. Query performance has not been benchmarked. Dependency lockfile and immutable CI action pins should be considered before release.
- Counts are received requests, not unique visitors. Counting GET endpoints are intentionally public and can be invoked directly; caching and shared cooldowns limit accuracy.

Do not label the project production-certified or publish a stable release solely on the basis of these tests.

## Staging verification before release
1. Provision a separate Worker and D1 database; apply all three migrations to the empty database. Configure fresh encrypted credentials. Never share production credentials or point staging at production D1.
2. Verify dashboard routes, administrator sign-in and invalid-password rejection, session persistence, logout, expiry, revocation across two sessions and rejection of the old session. Use a disposable test profile for registration, duplicate-name checks, settings and resets.
3. Verify accepted and suppressed totals match aggregates after overlapping requests, rate-limit rejection and renewal in staging. Avoid exhausting the live service's shared budgets.
4. Verify browser layout, badge exports, GitHub rendering and documentation instructions. Commit changes and inspect CI logs. Review remaining availability risks before selecting a release candidate.

References: https://developers.cloudflare.com/d1/worker-api/d1-database/ and https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/.
