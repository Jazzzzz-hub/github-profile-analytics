# Installation

## Existing deployment

For an existing v0.9.1 Worker, 1.0.0 has no intended runtime changes beyond version metadata. For older deployments, review the changelog and apply missing migrations; the 0.9.1 authentication change invalidates older administrator cookies. Back up the deployed source and D1 data. No new migration is required. Do not replace production secrets or run a database reset. Deploy `src/index.js` in the Cloudflare dashboard or use a separately reviewed Wrangler configuration. Verify root version, public dashboard, read-only badge and admin login.

## New instance

1. Install Node.js 22.13 or newer; clone the repository and run `npm install`.
2. Run `npx wrangler login` and `npx wrangler d1 create github-profile-analytics-db`. Choose a unique Worker/database name if necessary. Replace the placeholder database UUID in `wrangler.toml` with your own ID. Verify the DB binding is named `DB`.
3. Apply migrations to local state: `npx wrangler d1 migrations apply github-profile-analytics-db --local`.
4. Copy `.dev.vars.example` to `.dev.vars`; set a unique password (20–256 characters) and a random session secret (at least 43 characters). Generate a key using `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. Never commit this file. Start `npm run dev`; use localhost and the admin page to register a profile. If Secure cookies are not accepted by your browser locally, use a separate HTTPS staging deployment instead; do not disable cookie security.
5. After confirming the target database, apply migrations with `npx wrangler d1 migrations apply github-profile-analytics-db --remote`. These initialize tables, not profiles. Deploy with `npm run deploy`; immediately configure both encrypted production secrets using `npx wrangler secret put ADMIN_PASSWORD` and `npx wrangler secret put SESSION_SECRET`. Admin fails closed until both are set. Alternatively configure secrets via the dashboard.
6. Visit the new Worker HTTPS URL and sign in at `/admin`, register your GitHub username and select a cooldown. On `/dashboard`, replace the example username with yours and load analytics. Copy the badge Markdown into the profile README.

The existing dashboard defaults to Jazzzzz-hub; on a new installation enter your own registered username. The example UUID is deliberately not a real database ID. Review your Cloudflare compatibility date and bindings before deploying over an existing Worker. Wrangler installation and remote deployment have not been tested in the release build environment.

References: https://developers.cloudflare.com/d1/reference/migrations/ and https://developers.cloudflare.com/workers/configuration/secrets/.
