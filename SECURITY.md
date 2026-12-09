# Security policy

This project is pre-release; no production security guarantee or support SLA is offered. Report suspected vulnerabilities privately through GitHub private vulnerability reporting if enabled. Otherwise contact the maintainer through their GitHub profile to arrange a private channel; do not publish secrets, live exploit details or personal data in issues. Use an isolated instance for tests. Never stress-test the public demo without authorization.

Keep ADMIN_PASSWORD and SESSION_SECRET encrypted, restrict Cloudflare account access, and rotate secrets if exposed. From v0.9.1, changing either credential invalidates existing cookies while the new credentials are active. Use fresh secrets rather than reverting to old ones; revoke existing sessions when rotating credentials. The v0.9.1 upgrade also requires a fresh login. Old hashed session rows may remain until cleanup. Review audit records and platform usage; shared budgets are not comprehensive DDoS protection.
