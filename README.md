# GitHub Profile Analytics

Privacy-conscious GitHub profile request counter and SVG badge service, built by Jazzzzz with Cloudflare Workers and D1. MIT licensed. Version 0.9.0 is a pre-release.

**Features:** transactional counters; total or profile-wide cooldown mode; custom SVG badges; historical analytics and CSV export; authenticated administration, profile search, audit logs, session management and shared API budgets.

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

MIT; retain the existing LICENSE from the original repository.
