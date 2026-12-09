# Security policy

This project is pre-release; no production security guarantee or support SLA is offered. Report suspected vulnerabilities privately through GitHub private vulnerability reporting if enabled. Otherwise contact the maintainer through their GitHub profile to arrange a private channel; do not publish secrets, live exploit details or personal data in issues. Use an isolated instance for tests. Never stress-test the public demo without authorization.

Keep ADMIN_PASSWORD and SESSION_SECRET encrypted, restrict Cloudflare account access, and rotate secrets if exposed. Rotating the signing key invalidates existing cookies. Review audit records and platform usage; shared budgets are not comprehensive DDoS protection.
