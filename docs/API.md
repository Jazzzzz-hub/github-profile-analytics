# Public API

All public routes use GET. Replace `{username}` with a locally registered GitHub username (case-insensitive; 1–39 ASCII letters/digits/hyphens, no consecutive hyphens or leading/trailing hyphens). Registration does not verify GitHub ownership.

| Route | Response | Mutates profile counts? |
|---|---|---|
| `/` | Project metadata JSON | No |
| `/health` | Database health JSON | No |
| `/dashboard` | HTML analytics | No |
| `/dashboard.js` | Client script | No |
| `/api/count/{username}` | JSON including `counted`, `total_views`, `today_views`, `today_suppressed`, `cooldown_seconds`, `cooldown_remaining`, `counting_mode` | Yes |
| `/api/stats/{username}` | Basic JSON statistics | No |
| `/api/analytics/{username}?days=30` | JSON with `series`, `total_views`, `total_suppressed`, `today_views`, `last_7_days`, `last_30_days` | No |
| `/api/badge/{username}` | SVG preview | No |
| `/api/live/{username}` | SVG counting badge | Yes |

Analytics accepts days=7, 30 or 90 (default 30). Daily buckets use UTC; missing dates are zero-filled. SVG parameters: `label` (up to 40 characters), `color` and `labelColor` (six hex digits, no #), `style` (`flat`, `flat-square`, `for-the-badge`). Invalid colors/styles fall back to defaults.

HTTP responses: 200 success; 400 invalid username/range; 404 unknown route/profile; 405 unsupported public method; 414 excessive URL; 429 budget exhausted; 500 internal error. A rate-limited live badge returns JSON rather than SVG. Read-only requests still reserve a shared budget. Counting GET requests are intentionally state-changing to support image embeds; do not use them for monitoring.

## Administration

`GET /admin/login`, `POST /admin/login`, `GET /admin`, `POST /admin/logout`, `POST /admin/profiles`, `POST /admin/sessions`, `POST /admin/reset`. Private form routes are not a public automation API. They require an authenticated session (except login), exact same-origin POST and CSRF tokens for authenticated writes. Reset is destructive and requires exact username confirmation. v0.9.1 also rejects duplicate form fields and incorrect form media types, and checks session existence in the administrative write batch. Use the dashboard rather than crafting requests.
