# Passo Hours

Single-owner pilot, not a public release. The Qwik v2 workspace, WXT toolbar popup, private client portal and MCP endpoint use one transactional command service. No prototype client records or draft legal notices are included.

## Run locally

Use Node 22.24+, pnpm 10.33 and a running Docker daemon on Linux. The workspace pins Supabase CLI `3.4.0` and PostgreSQL 17. No global Supabase install, hosted project, or `.env` file is required.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Choose **Start defaults**, **Select services**, or **Start with email sign-in**. After five seconds of inactivity the defaults start automatically. Any input cancels the countdown. Use the arrow keys to move, Space to toggle services and Enter to confirm.

| Command                         | Starts                                    |
| ------------------------------- | ----------------------------------------- |
| `pnpm dev --defaults`           | Web, WXT and local Supabase               |
| `pnpm dev --services web`       | Workspace, portal, MCP and local Supabase |
| `pnpm dev --services extension` | WXT only; Docker isn't required           |
| `pnpm dev --exclude extension`  | Defaults without WXT                      |
| `pnpm dev --auth`               | Both apps with email sign-in via Mailpit  |
| `pnpm supabase:start`           | Local stack and migrations, then returns  |

`--services` and `--exclude` accept comma-separated lists or repeated flags. Web always requires Supabase. Starting web starts or reuses the `passo-hours` stack, applies pending local migrations and reads the connection settings from the pinned CLI. The first start downloads Docker images. The launcher checks the selected app ports before starting Docker and reports conflicts without stopping other sessions.

### Live controls

| Key            | Action                                                                                    |
| -------------- | ----------------------------------------------------------------------------------------- |
| `h` / `u`      | Toggle help / reprint URLs and the unpacked extension path                                |
| `r` / `s`      | Restart all apps / choose which apps to restart                                           |
| `a`            | Switch web between the shared local owner and email sign-in, restarting only web          |
| `q` / `Ctrl+C` | Stop apps; when using Supabase, choose whether to keep it running, stop it too, or resume |

`--keep-platforms` skips the shutdown question and leaves Supabase running. In non-interactive sessions the launcher skips prompts and prints plain logs. Termination signals stop the session's apps, not the shared database. Use `pnpm dev --help` for all options.

### Try the workflow

1. Open `http://localhost:5240` or `http://127.0.0.1:5240`. Local development skips sign-in and uses a single persistent workspace in Supabase Postgres, separate from any accounts created with email. All browsers on this machine share it. Use the **same address** for sign-in, pairing, MCP and private links: grants and browser storage are origin-specific.
2. Enter your business name and choose a billing time zone. The invoice prefix defaults to the uppercase first word (`Passo Works` → `PASSO`). Create a client and project, then choose an hourly rate. Manual entry and calendar inputs use the browser time zone. Issuance and payment dates use the billing time zone.
3. At `chrome://extensions`, enable developer mode and load `apps/extension/.output/chrome-mv3-dev` while WXT is running. WXT uses `127.0.0.1:5241` for hot reload only. Pair with the workspace on `5240`, not the WXT server. WXT adds development-only permissions for hot reload. To inspect the actual permission-free package, use `pnpm build` and load `apps/extension/.output/chrome-mv3` instead.
4. In Settings → Extension, create a token and paste it and the workspace origin into the popup. The token grants 12 hours of timer and theme access. Disconnect clears the local token; revoke the grant in web Settings to invalidate it server-side. Closing the popup does not stop tracking. Neither build installs page controls.
5. Stop a session, review it in Invoices, supply a public description, payment instructions and due date, then issue the draft. Settings can create a client bookmark. Keep it private: anyone holding the link can read issued invoices until revocation, replacement or expiry (365 days). Receipts record payments made elsewhere.

To test sign-in or reopen a previous email-based workspace, start with `HOURS_LOCAL_AUTH=1 pnpm dev`. Choose **Continue with email** and get the six-digit code from [Mailpit](http://127.0.0.1:55424). No email is delivered externally.

Use `pnpm supabase:stop` to stop this project's containers without removing their data. `pnpm supabase:status` prints the CLI status, which includes credentials; don't share its output.

Use [Supabase Studio](http://127.0.0.1:55423) to inspect Auth and the private `hours` schema. The API uses port `55421` and Postgres uses `55422`. Start via the commands above, not bare `supabase start`: the launcher uses a Docker bridge bound to loopback. Don't tunnel the local stack or use real customer data. Earlier embedded development data in `.local/postgres` is left untouched and isn't assigned to a Supabase account.

## Checks

- `pnpm check` runs Vite+ formatting, lint and type checks. `pnpm format` applies formatting.
- `pnpm test:dev` runs the dev CLI suite. `pnpm test` runs all Vite+ tests, including service tests against disposable PGlite databases. Only these isolated tests use PGlite.
- `pnpm build` bundles the web app and WXT extension. For a usable production web build supply the public Supabase variables below.
- `pnpm test:browser` builds the MV3 package, starts the web server on port 5240 and exercises Supabase email sign-in, tracking and billing with a unique local test account in Chromium. Stop the web app first. Install Playwright Chromium or set `CHROMIUM_PATH` to a Chromium executable supporting unpacked extensions.

## Cloudflare and Supabase

The web bundle, API, portal and MCP are served on a single Cloudflare Worker custom domain. Cloudflare manages the DNS record and certificate when deploying to an existing active zone. The deploy command does not register or transfer a domain. The database and authentication provider are Supabase, not part of the Worker deployment.

1. Use an isolated Supabase project. Configure email OTP templates with `{{ .Token }}`, Google sign-in, redirect allowlists and rate limits. Enable only the intended test accounts.
2. Apply the files in `supabase/migrations` in order as a dedicated owner of the private `hours` schema. Keep it outside PostgREST's exposed schemas. The Worker must use a connection that owns these tables (RLS denies non-owners); do not use a browser credential for SQL. Back up the database before upgrades.
3. Authenticate Wrangler to the intended Cloudflare account and provision `DATABASE_URL` as a Worker secret using `pnpm exec wrangler secret put DATABASE_URL`. Use the TLS Postgres pooler URL. Never put it in a `VITE_` variable.
4. Export `HOURS_DOMAIN` (bare hostname), `VITE_SUPABASE_URL` (HTTPS origin), `VITE_SUPABASE_PUBLISHABLE_KEY` (public `sb_publishable_` key), and optionally `MCP_CLIENTS` (JSON object mapping pre-registered public client IDs to exact HTTPS callback URLs). Run `pnpm run deploy --dry-run`. Only run `pnpm run deploy` when ready to publish and attach that domain.

MCP clients use `/mcp` with OAuth code + S256 PKCE and the full endpoint as `resource`. Consent picks individual tools; enabled writes execute immediately. Authorization codes expire in two minutes, access tokens in one hour. Reconnect after expiry. Use the same operation UUID and arguments on retries. No clients are registered by default.

## Boundaries

- One workspace per authenticated owner. The server locks its JSONB row and commits each domain change with an operation ledger entry. This is a pilot storage model, not the planned multi-member relational schema. JSON export is not a database backup.
- Online only, with periodic refresh. No offline queue, Realtime, team roles, plan enforcement, custom branding, Clockify migration, scheduled invoice slicing, PDF delivery, FX, combined allocations or reversals yet. Current invoices reserve entire sessions. The portal shows issued invoices and receipts, not estimates, tasks or team identities.
- MCP covers a subset of commands; independent assistant interoperability, managed and self-hosted restore drills, hosted Supabase sign-in, Worker database connectivity, domain provisioning and accessibility release checks still need validation. Do not present the review drafts as effective policies.
