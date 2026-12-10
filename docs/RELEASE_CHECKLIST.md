# Release candidate 1 — isolated installation

Keep production on 0.9.1. Use a new Worker `github-profile-analytics-rc` and database `github-profile-analytics-rc-db`. Do not bind the production database, reuse production secrets, or commit a real staging configuration. Use a local extracted copy of the project.

## PowerShell setup

```powershell
node --version
npm install
npm run check
npm test
npx wrangler login
npx wrangler d1 create github-profile-analytics-rc-db
```

Copy `wrangler.toml` to `wrangler.rc.toml`, change the Worker name and database name to the names above, and replace the placeholder database UUID with the new database UUID. Keep binding `DB`. Confirm the target before each command.

```powershell
npx wrangler d1 migrations apply github-profile-analytics-rc-db --config wrangler.rc.toml --remote
npx wrangler deploy --config wrangler.rc.toml
npx wrangler secret put ADMIN_PASSWORD --config wrangler.rc.toml
npx wrangler secret put SESSION_SECRET --config wrangler.rc.toml
```

Use a fresh unique 20–256 character password and a fresh random 32-byte Base64 signing secret; generate the latter locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. Never paste secrets into an issue, commit, or chat.

## Acceptance checks

- [ ] Root reports 1.0.0-rc.1, health reports connected DB, new profiles table empty.
- [ ] Sign in, register disposable `gpa-rc-test` with total mode; duplicate rejected. On dashboard enter this username and load analytics.
- [ ] Read-only badge and analytics do not increment; five sequential count requests increment exactly five.
- [ ] Change to 60-second cooldown; reset only disposable profile; concurrent count requests accept exactly one in a single window.
- [ ] Open second browser session; revoke other sessions; second session rejected, current session remains usable.
- [ ] Verify wrong password rejection, logout, inactivity and absolute expiry; verify no unauthorized administrative writes.
- [ ] Verify shared budgets, HTTP 429, Retry-After if present, minute/day renewal and no counter increments on rejection, only in staging.
- [ ] Check lifetime totals equal daily aggregates, audit records, theme persistence, mobile layout, export and badge embedding.
- [ ] Review dependency resolution, immutable CI pins, and shared-budget availability risks; document any accepted limitations.
- [ ] CI passes on candidate commit. Do not promote to stable until release gates are reviewed.

The offline SQLite adapter is not actual D1. See RELEASE_VALIDATION.md for recorded staging results and outstanding gates. The commands above describe the original release candidate setup.
