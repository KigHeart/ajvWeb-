# Ajentir self-hosted deployment

Ajentir is being moved away from managed application backends. The intended deployment is a single Ajentir-controlled machine running the Node.js application and a local SQLite database. No Cloudflare, Firebase, CAPTCHA vendor, hosted database, or external authentication account is required for this self-hosted target.

## Current scope

- Express serves the API and, in production mode, the built React application from the same origin.
- SQLite stores public inquiries in `data/ajentir.sqlite` (or `AJENTIR_DB_PATH`).
- `POST /api/inquiries` validates bounded fields, enforces a process-local limit of five requests per minute per socket IP, and writes parameterized SQL.
- `GET /api/health` is a non-sensitive health check.
- The database directory must be writable by the service account and backed up.
- The server deliberately does not trust `X-Forwarded-For`. If a reverse proxy is later introduced, configure only its exact trusted IP range; never enable blanket proxy trust.

## Run locally

Requires Node.js 22 or newer.

```powershell
npm install
npm run lint
npm run test:server
npm run build
npm run dev
```

To route the public inquiry form to SQLite, set `VITE_INQUIRY_TRANSPORT=self-hosted` in your local `.env` before starting the server. The default is the existing Firebase transport; the GitHub Pages build must keep that default because Pages cannot host the API. Open http://localhost:3000. The database is created automatically at `data/ajentir.sqlite`.

## Run as a self-hosted production service

Build with `npm run build`, then run with `NODE_ENV=production` and a persistent writable `AJENTIR_DB_PATH`. Put the process behind a TLS-terminating reverse proxy on a machine Ajentir controls. Restrict inbound network access to the proxy and SSH administration; do not expose the Node process directly to the public internet without TLS and host firewall rules.

The repository does not currently include a systemd unit or Windows service wrapper. Those should be added for the actual host OS rather than guessing the target platform.

## Security boundaries and known limitations

- The public inquiry endpoint is unauthenticated by design. It has schema validation, a honeypot-compatible field, body limits, and a basic process-local rate limiter. This is abuse friction, not bot-proofing.
- Rate-limit state resets on process restart and is not shared across multiple server processes. Keep one API process until a shared limiter is deliberately engineered.
- The current admin portal and some public configuration still use Firebase. This commit does not claim Firebase independence. Admin identity, session management, admin APIs, and data migration are separate phases; Firebase must remain intact until those are migrated and verified.
- GitHub Pages remains the existing public deployment while the self-hosted backend is developed. GitHub Pages cannot run this Express server. Do not switch production traffic until a self-hosted host is available and the complete application has passed end-to-end tests.
- SQLite is appropriate for a single-host, modest-write workload. Use PostgreSQL only when measured concurrency, availability, or multi-host requirements justify it.
- Do not add model credentials or agent execution to the public web process. A future agent runtime must be separately permissioned and auditable.

## Data protection

The `data/` directory is excluded from version control. Back up the SQLite database while using SQLite's backup mechanism or a consistent snapshot; test restoration. Restrict file permissions to the service account. Never commit the database, production exports, secrets, or inquiry data.

## Agentic inquiry qualification (opt-in)

The agent runtime is a separate process. Configure its own environment using `.env.agent.example`, then build and start it with `npm run build:agent` and `npm run start:agent`. The runtime needs a private model-provider key and a random `AJENTIR_AGENT_API_KEY` of at least 32 characters. Do not place either secret in the React/Vite environment or GitHub Pages.

On the self-hosted API, set:

- `AJENTIR_AGENT_INTAKE_ENABLED=true`
- `AJENTIR_AGENT_RUNTIME_URL=https://<private-agent-runtime-host>`
- `AJENTIR_AGENT_API_KEY=<same shared service key>`

Leave the feature disabled until the separate runtime is deployed, reachable over HTTPS, and configured with the matching key. Local development may use an HTTP localhost URL. The API saves the inquiry first, queues qualification, sends only the business intake fields needed for assessment (not the contact name or email), and stores the structured result in SQLite. Queued work is retried on API restart. Portal users can inspect the assessment and its ledger hash.

The assessment is advisory and explicitly requires human review. It does not send customer messages, change inquiry status, quote prices, create contracts, or execute external actions. If the runtime is unavailable, the inquiry remains safely stored and the assessment is marked failed for manual follow-up. No AI processing occurs while the feature flag is false.

### Connecting the GitHub Pages portal to the self-hosted API

If the public frontend remains on GitHub Pages while the API runs on a separate Ajentir-controlled host:

1. Add a GitHub Actions repository variable named `VITE_API_BASE_URL` containing the API origin only, for example `https://api.your-ajentir-domain.example` (no trailing slash). It is a public URL, not a secret.
2. Set `AJENTIR_ALLOWED_ORIGINS=https://kigheart.github.io` on the API host. Add other exact production origins as comma-separated values only when required.
3. Re-run the Pages deployment. The frontend then sends portal/API requests to that configured origin; without the variable it continues to use same-origin `/api` paths.
4. Keep TLS enabled. The API CORS middleware permits only configured origins and the required Authorization/Content-Type headers; it does not enable credentialed cross-origin cookies.

Do not point the public site at an API host until that host has valid TLS, firewall restrictions, backups, admin authentication and the required environment secrets.
