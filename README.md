
# GitHub Profile Analytics

[![Regression tests](https://github.com/Jazzzzz-hub/github-profile-analytics/actions/workflows/ci.yml/badge.svg)](https://github.com/Jazzzzz-hub/github-profile-analytics/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![GitHub Release](https://img.shields.io/github/v/release/Jazzzzz-hub/github-profile-analytics?color=238636)](https://github.com/Jazzzzz-hub/github-profile-analytics/releases/latest)
![Status](https://img.shields.io/badge/status-stable-brightgreen)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)
![Database](https://img.shields.io/badge/Database-Cloudflare%20D1-F38020)

GitHub Profile Analytics is a free, open-source and self-hosted GitHub profile view counter featuring custom SVG badges, historical analytics, configurable cooldown-based counting, CSV exports and a secure administration dashboard.

Built with Cloudflare Workers, Cloudflare D1 and JavaScript, it provides a lightweight, privacy-conscious alternative to traditional GitHub profile visitor counters.

Developed and maintained by **[Jazzzzz](https://github.com/Jazzzzz-hub)**.

## Live demonstration

- [Analytics Dashboard](https://github-profile-analytics.jazzzzz.workers.dev/dashboard)
- [Application API](https://github-profile-analytics.jazzzzz.workers.dev/)

## Features

- Transactional counter engine
- Total and configurable cooldown counting modes
- Customisable SVG badges
- Historical analytics and activity charts
- CSV statistics export
- Responsive dark and light dashboard themes
- Authenticated administration centre
- Searchable profile management
- Administrative audit logs
- Secure session management
- API rate limiting and request budgets
- Database integrity verification
- Automated regression testing through GitHub Actions
- Self-hosted serverless architecture
- No raw visitor IP addresses stored by the counter

## Quick start

See [installation](docs/INSTALLATION.md) for database setup, secrets and deployment. Register your username via `/admin` and use `/dashboard` to generate your badge.

```markdown
![Profile Views](https://YOUR-WORKER.workers.dev/api/live/YOUR-USERNAME?color=238636&style=flat)
```

For a non-counting preview use `/api/badge/YOUR-USERNAME`.

## Development

Node.js 22.13+ is required. Run `npm run check` and `npm test` for offline syntax and SQLite-backed regression tests. Install Wrangler with `npm install` for local Worker development. See [API](docs/API.md), [architecture](docs/ARCHITECTURE.md), [security](SECURITY.md) and [contributing](CONTRIBUTING.md).

## Accuracy and privacy

Counts are received requests, not individual visitors. GitHub's image proxy can cache requests; cooldown mode may suppress unrelated genuine visitors. Direct requests can increase counts. Public stats are intentionally public. The counter stores no visitor IP or browser fingerprint; login protection stores a keyed hash derived from the connecting IP. Platform-level logs may contain additional metadata. Shared rate limits can temporarily deny legitimate requests and do not prevent all resource exhaustion. This is not a production security certification.

## License

This project is open-source software licensed under the [MIT License](LICENSE).

Copyright © 2026 Jazzzzz.
