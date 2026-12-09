# Architecture

GitHub image proxy or browser -> Worker -> shared D1 budget reservation -> counter transaction or read query -> JSON/SVG. The dashboard uses same-origin JavaScript and APIs; administration is server-rendered. No external frontend library is required.

`profiles` holds lifetime totals and cooldown settings; `daily_stats` holds UTC aggregates; `request_cooldowns` stores one global key per profile. Counter updates run in a D1 batch. Total mode uses cooldown zero. Accepted and suppressed counts are distinct from budget reservations. The limiter has three shared scope rows: counting 60/min and 5000/day; reading 120/min and 10000/day; login 20/min and 300/day. Fixed windows are UTC; denied requests do not increment profile counters.

Admin sessions store keyed hashes, absolute expiry (8h) and inactivity timeout (30min). Cookies are signed, Secure, HttpOnly and SameSite=Strict. Login attempts use a keyed connecting-IP hash and five-attempt lockout with a 15-minute window; successful login clears its attempt record. Admin audit logs track successful management operations. Expired records are cleaned on admin access/login, not by a background schedule.

Known limitations: shared budget exhaustion affects all profiles; limiter writes consume D1 resources; GitHub caching prevents exact visitor attribution; public profile registration is not ownership verification. The test adapter is SQLite in one Node process, not distributed D1. Admin views currently query multiple sections even when only one is displayed. Further security/performance testing is required before 1.0.
