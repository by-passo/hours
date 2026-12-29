# Passo Hours

Single-owner pilot, not a public release. The Qwik v2 workspace, WXT side panel, private client portal and MCP endpoint use one transactional command service. No prototype client records or draft legal notices are included.

## Product scope

Start with the [implementation audit and roadmap](docs/roadmap.md) for working flows, gaps, evidence and next steps. The [product principles](docs/principles.md) explain why; the [implementation guide](docs/implementation.md) describes the target, not the current build. The [privacy](docs/privacy-policy.md) and [terms](docs/terms-of-service.md) files are engineering checklists, not notices or agreements.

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

`--services` and `--exclude` accept comma-separated lists or repeated flags. On Linux, starting an app session replaces this checkout’s previous web and WXT servers, even after losing the old terminal. The new selection determines which apps start. Other checkouts, unrelated listeners and Supabase are left alone. A Supabase-only run does not replace any apps. Use `s` in a running session to restart just one app.

Web always requires Supabase. Starting web starts or reuses the `passo-hours` stack, applies pending local migrations and reads the connection settings from the pinned CLI. The first start downloads Docker images. The launcher checks the selected app ports before starting Docker and reports any remaining conflicts.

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
2. Name the workspace and confirm the suggested time zone. The optional questions about organization size, industry, discovery and your starting goal are saved with the workspace; they do not select a plan or enable team features. Projects, Clients, Invoices and Reports each have a welcome screen. Once you have records, the tray beside your account shows your next step and progress. Dismiss it with **×**. **Import from another platform** lets you migrate without creating a project first. Or create a personal project (for example, **Studying**), add a client project, or **Skip project**. Billable projects need a currency and hourly rate. You can add a rate later in Projects and choose billability per entry. The workspace name isn't a billing identity. Confirm your name or business name and billing time zone in Settings or when creating your first invoice.
3. At `chrome://extensions`, enable developer mode and load `apps/extension/.output/chrome-mv3-dev` while WXT is running. WXT uses `127.0.0.1:5241` for hot reload only. Pair with the workspace on `5240`, not the WXT server. WXT adds development-only permissions for hot reload. The production package requests only Chrome's `sidePanel` permission, not page or tab access.
4. Open Passo Hours from the toolbar → **Connect to Passo Hours** → check your workspace and **Allow connection** in the web tab. The side panel can remain open while you approve. No pasted token or page access. The default unpacked build uses `http://localhost:5240`; choose **Use another server** for `http://127.0.0.1:5240` or a self-hosted HTTPS origin. Set `WXT_WORKSPACE_URL` to the public HTTPS origin when building for distribution. The device grant lasts 30 days with automatically renewed hourly access. Use **Disconnect** in the panel or **Revoke** under **Settings → Profile**. The panel follows this device’s theme and shows today at the right of its recent days; scroll for earlier history. Connections approved before history access was added must disconnect and reconnect to approve it. Closing the panel doesn’t stop tracking. Chrome controls which side it appears on. After the manifest changes, reload the extension from `chrome://extensions`.
5. In **Clients**, enter a name and enable **Bill this client** if needed. You can also choose **Add client** from the client list inside **New project**. The billing contact name and email are private. The suggested country uses your connection or device settings without asking for location access. Check it against your client’s address. Existing free-form addresses are preserved. US ZIP and Brazilian CEP suggestions identify their external providers. Payment terms count from the issue date. Each client has a **Preview portal** action. Opening a preview does not share it. To grant access choose **Share portal**, review whether to include progress, then **Create private link**. Anyone with this link can read this client’s issued invoices and payment instructions, plus any shared progress, until revocation, replacement or expiry (365 days). Use **Manage link** to revoke or replace the link. Pre-existing links remain invoice-only unless replaced.
6. Timesheet, Reports, Projects and Invoices share the client/project filter in their headers. The selection stays in this browser, scoped to the account, across navigation and reload. Choose a project to open its details, or leave **All projects** selected to see the matching list. In **Projects**, edit the hours budget and private cost estimate and review work by billing period. In **Invoices**, review billable work, supply a public description, payment instructions and a due date, then issue the draft. Recording a receipt acknowledges funds received elsewhere. A project-filtered invoice remains the full invoice, not a project-only balance; records without a reliable project link are omitted.

Use **Ctrl+B** to collapse or expand the desktop sidebar. The shortcut leaves text editing and dialogs alone. The last state is saved per account in this browser across reloads and sessions. In a short window, scroll through Settings above the fixed account footer.

Empty date fields show the format for your browser’s region. For December 7, 2026, type `7/12/2026` in Brazil or `12/7/2026` in the US. You can also paste `2026-12-07`. Open the calendar with its icon or **Alt+Down** to see the day you typed. Use the arrows to move, Page Up/Down for another month, Enter to choose and Escape to dismiss. Picking a day or billing period updates the text. Billing dates still use the issuer's time zone; tracking uses the browser's local day and time.

To test sign-in or reopen a previous email-based workspace, start with `HOURS_LOCAL_AUTH=1 pnpm dev`. Choose **Sign in** on the coming soon page, then **Continue with email** and get the six-digit code from [Mailpit](http://127.0.0.1:55424). No email is delivered externally.

Under **Settings → Profile** (`/settings/profile`, also accessible from `/connections`) you can manage appearance, analytics consent, MCP and connected apps. **Edit setup** reopens your saved workspace and optional onboarding details. Choose an existing project to update, create one, or skip the project step. Review the changes before saving. A new default rate never reprices old time. **Cancel** discards unsaved changes.

### Billing cycles and invoice work

Set a client project's billing cycle at creation or under **Projects → Edit project**. Hover or focus the chip at the right of the chart toolbar for the current billing period. Click it to edit the project. Weekly starts on Monday, every 14 days uses the first review date as its boundary, and monthly starts on the first. **Off** leaves the service period manual. Review dates do not issue invoices.

The **Invoices** chart separates **Unbilled** (an estimate for completed billable work available to invoice), **Open** and **Paid**. Unbilled uses the month each session started in the issuer's time zone. Issued amounts use the issue month. A private draft reserves its work, so it is neither available nor due. Select a month to see the split in the selected currency.

In **Invoices → New invoice**, choose the client and project in the pinned header. An existing draft’s client stays fixed. Check the issue and due dates in **Invoice dates** at the top of the form.

**Work** starts on the most recent period with available work. The shortcuts show only periods with eligible sessions, newest first. **All weeks**, **All fortnights** or **All months** also shows inactive periods and a daily breakdown. The current period ends today. Edit **From** and **Through** for a custom range. If projects follow different schedules, select a project for shortcuts or use manual dates across the client.

In **Review entries**, matching tasks appear together, longest first. A task is the description you logged for that entry. Expand a group to check the original times and prices or exclude individual sessions. Choose **Grouped → Project → Task** to print the hours for each task within each project. For individual sessions, choose **Per entry** and turn on **Task**.

Click or drag Project, Period, Time and Client into **Public description**. In both **Public description** and **Show in invoice**, click an inserted field to hide or show it in place. Drag or use Alt + Left/Right to reorder. A new invoice for one project can reuse its last issued wording. Review dates and amounts, especially when an older invoice had only plain text. Payment instructions and links start blank each time.

The floating dock has a back button, the draft save status and **Create invoice**. Check the total on the sheet, then use **Create invoice** to confirm, save pending changes and issue the invoice. It does not send email.

The A4 preview stays at the top of the right pane. Drag the divider or focus it and use the left and right arrows to resize. This browser remembers the split per account. Double-click the divider or press **Enter** to restore automatic sizing. Long invoices scroll independently. On narrow screens the preview follows the payment instructions.

Opening the editor alone does not reserve work. Editing automatically saves a private, unnumbered draft, even before payment instructions are complete. Wait for **Draft saved** before refreshing. If a save fails, retry it or correct the indicated fields.

### Invoice payment instructions

In a draft, scroll to **Payment instructions** below the public description. Choose English or Portuguese and the sections for this invoice: payment link and accepted methods, Pix link, direct Pix transfer, outstanding invoices or time report. The client’s language and preferred Higlobe or Pix methods suggest defaults. Provide the actual links and transfer details for this bill. For USD invoices a Pix link can include a manually entered BRL rate, date and source; this is explanatory text, not a conversion of the amount due.

Insert the text, edit it freely and check the live preview before issuing. Standalone HTTPS URLs are clickable in the document. Never use a private portal bookmark. If the draft total changes, review the links and replace any that no longer match. Reference links do not combine invoices or publish time entries. Passo Hours does not create or revoke external payment links, fetch exchange rates or confirm payment from a click.

### Optional Umami analytics

No analytics requests are sent by default. To use the existing `https://analytics.passo.works` instance, provide `VITE_UMAMI_URL=https://analytics.passo.works` and the site's public UUID as `VITE_UMAMI_WEBSITE_ID` **at web build time**. Self-hosted installations can choose their own HTTPS origin. These are public build values, not login credentials or API keys. Enable collection in Umami and verify an event in its dashboard before relying on it.

Each owner must opt in on this browser during onboarding or under **Settings → Profile → Usage analytics**; they can turn it off there. Browser Do Not Track and Global Privacy Control are respected. The integration sends only allowlisted feature events and selected onboarding categories to Umami's `/api/send`; it does not send names, free text, amounts, account IDs, private routes, query strings or referrers. The analytics server still receives the browser's IP address and user agent. No analytics run in the extension or client portal. Review consent and retention requirements before release.

### Export and restore a workspace

1. Stop any running timer, then choose **Settings → Workspace → Export workspace JSON**. Keep `passo-hours.json` private. It is unencrypted and includes client details, private notes, prices, payment instructions and recorded payments.
2. Sign in to the destination account and choose **Restore from JSON** on the welcome screen. If you already completed setup without adding records or a billing identity, the same action is in **Settings → Workspace**. Revoke any connected apps first. Restore is not available in the shared, unsigned local owner mode. For a local rehearsal, use `pnpm dev --auth` with a fresh test email and synthetic data.
3. Select the file (up to 8 MB). Check the destination email, workspace and record counts. Preview stays in the browser. **Restore workspace** submits the records for a second check and a single transaction. It replaces setup and appearance only in an otherwise empty workspace, never merging into existing work. Compatible earlier raw JSON downloads are accepted.
4. Compare the restored records, invoice numbers and outstanding balances before issuing anything else. The original workspace is unchanged. Use only one copy for future billing. Reconnect devices and assistants and create new portal links as needed.

The transfer includes settings, clients, projects, rates, time, drafts, issued invoices, receipts, numbering counters and saved Clockify records. It excludes documents, logins, grants, operation history, browser preferences such as analytics consent and filters, and unconfirmed imports. Download private PDF copies separately from **Invoices** before transferring your workspace. It does not recover anything newer than the file or replace database backups.

**Delete account** is different: confirming the signed-in email and typing `DELETE` permanently removes the login, workspace, imported PDFs, grants and operation history. It’s unavailable in shared local mode, while a timer runs or after an invoice has been issued. Do not delete a workspace to test a restore.

Use `pnpm supabase:stop` to stop this project's containers without removing their data. `pnpm supabase:status` prints the CLI status, which includes credentials; don't share its output.

Use [Supabase Studio](http://127.0.0.1:55423) to inspect Auth and the private `hours` schema. The API uses port `55421` and Postgres uses `55422`. Start via the commands above, not bare `supabase start`: the launcher uses a Docker bridge bound to loopback. Don't tunnel the local stack or use real customer data. Earlier embedded development data in `.local/postgres` is left untouched and isn't assigned to a Supabase account.

### Clockify invoice PDFs

During onboarding, **Preview import** requests available invoice PDFs automatically. Each export uses one additional [Clockify API](https://docs.clockify.me/) request. To omit documents, choose **Advanced → Invoice PDFs → Skip PDFs**. Review any unavailable files before confirming. The invoice records still import if Clockify denies an export.

Confirming the import saves each PDF privately with its invoice. Files can be up to 4 MiB each. Larger collections continue in the next import batch without another key. In **Invoices**, open a historical invoice and choose **Download PDF** when a copy is available. Clients and connected apps have no access to these files.

A repeat Clockify import can attach available copies to matching historical records. It keeps the first saved PDF. Keep the documents you sent to clients separately because Clockify can regenerate the PDF at export time.

### Clockify to two weekly invoices

1. Use a private, authorized workspace. Rehearse with a test account and `pnpm dev --auth` (local email via Mailpit); the default shared dev owner is **not** a private account. The browser test mocks Clockify and needs no key.
2. Open **Import data** from the getting started tray or **Settings → Workspace → Import from another platform** (`/import`). Choose **Clockify → How to get an API key**. In [Preferences → Advanced](https://app.clockify.me/user/preferences#advanced), generate a dedicated key. It has [your Clockify permissions](https://clockify.me/help/troubleshooting/general-api-troubleshooting/can-i-restrict-api-key-access), not a read-only scope. Paste it only in the masked field, never in chat or a configuration file. Leave **Advanced → Clockify data region** on Automatic unless your workspace uses a specific server.
3. **Preview import** reads the active workspace’s clients, projects, your own time and available invoice history. The browser sends the key directly to Clockify, never to Passo’s server. Delete the dedicated key in Clockify once the preview loads. The same account and browser can resume a preview for 24 hours, including expanded branches and selections. Interrupted downloads need the key again. **Discard preview** clears staged work, not confirmed history.
4. Check the source account and the totals by currency. Open the table to choose which hours to add to your tracker. Eligible hours start checked, except for overlaps. Expand repeated descriptions to check individual sessions.
5. Open **Review overlaps**. Click an entry to track it, choose **History only** to skip the group, or use **Both** to count the shared time once. Check the adjusted times before continuing. **Apply to all** repeats the choice for compatible groups in this batch. You can still change any group. Existing tracker time takes priority. New projects receive different colors in Timesheet. **Confirm unbilled hours & import** adds the selected hours to your tracker. Only include your own uninvoiced work, especially when Clockify left the billing status blank. Confirm up to 5,000 records per batch. All originals stay in private history. Historical invoices appear in the invoice list and activity chart without creating debt or payments. Retain original documents separately.
6. In **Invoices**, choose a client → **New invoice** → **All weeks** → **With work only** and select the first week. Use **Review entries** to check the selected work. A **Task** is the time entry’s description. Imports use the Clockify task name only if the log description is blank.
7. **Single line** uses the public description. To print tracked tasks, choose **Grouped → Project → Task**, or choose **Per entry** and turn on **Task**. Adjust wording for an individual session in **Review entries** without changing Timesheet. Click a field to show or hide it, and drag or use Alt + Left/Right to reorder. Check the result in the A4 preview.
8. Check the due date under **Invoice dates** and review both parties and the payment instructions on the sheet. Compare totals with your records. The app groups identical public descriptions at one rate before rounding. A session crossing a period boundary is billed in full in the period when it started, using the billing time zone.
9. Once **Draft saved** appears, go back to Invoices to prepare the other week, or use **Create invoice** to issue the reviewed bill. Check the amount, client and proposed ID before confirming. Issuing is irreversible in this pilot and makes the invoice visible to active client links. **Print / Save as PDF** prints just the issued document; verify the saved file and deliver it separately. Importing does not change anything in Clockify. Reconcile there to prevent duplicate billing.

## Checks

- `pnpm check` runs Vite+ formatting, lint and type checks. `pnpm format` applies formatting.
- `pnpm test:dev` runs the dev CLI suite. `pnpm test` runs all Vite+ tests, including service tests against disposable PGlite databases. Only these isolated tests use PGlite.
- `pnpm build` bundles the web app and WXT extension. Local page titles start with `[L]`. Use `TARGET=preview pnpm build` for `[P]`. Production leaves titles unprefixed. For a usable production web build supply the public Supabase variables below.
- `pnpm test:browser` builds the MV3 package, starts the web server on port 5240 and exercises Supabase email sign-in, tracking, billing and a JSON transfer between two disposable local test accounts in Chromium. Stop the web app first. Install Playwright Chromium or set `CHROMIUM_PATH` to a Chromium executable supporting unpacked extensions.
- `node tests/perspective-browser.ts` checks shared filters, project-scoped invoicing, create-and-return, keyboard use and responsive layouts against synthetic records. No database is needed.
- `node tests/invoice-period-browser.ts` checks cycle shortcuts, manual dates, grouped tasks, description fields, multilingual payment instructions, unbilled activity, autosave retries, direct issuance and the independent A4 preview with synthetic records. No database is needed.
- `node tests/date-input-browser.ts` checks the shared calendar, typed dates, field limits, billing versus local days, and preservation of time-entry seconds.
- `node tests/choice-browser.ts` checks that the committed option and checkmark stay in place during pointer and keyboard navigation.
- `node tests/invoice-period-postgres.ts` checks the same billing rule against local Supabase Postgres in a rolled-back synthetic transaction. It starts or reuses the local stack.
- `node tests/worker-build-smoke.ts preview` runs a previously packaged `.ci-build/worker/worker.js` and the built web assets locally, with a synthetic sign-in and unauthorized API check.
- `node tests/reports-browser.ts` uses a temporary loopback server and synthetic workspace to check repeated clicks on week controls and keyboard navigation in the client filter. No database is needed.
- `node tests/client-editor-browser.ts` uses synthetic records and a packaged extension to check the client editor, sidebar, theme, native side panel and paged history. Build the extension first; no database is needed.
- `node tests/onboarding-browser.ts` checks onboarding, guidance and analytics consent using a synthetic workspace and intercepted Umami responses. No database is needed.
- `node tests/otp-email-browser.ts` renders the [sign-in email](supabase/templates/otp.html) offline with a synthetic code. See the [email design and testing guide](supabase/templates/AGENTS.md). Restart the local Supabase stack, not just Vite, to apply Auth configuration changes.

## Cloudflare and Supabase

The web bundle, API, portal and MCP are served on a single Cloudflare Worker custom domain. Cloudflare manages the DNS record and certificate when deploying to an existing active zone. The deploy command does not register or transfer a domain. The database and authentication provider are Supabase, not part of the Worker deployment.

The intended deployment path is PR → `main` for **preview**, then PR → `production` for **production**. GitHub Actions validates each change and deploys separate Cloudflare Workers and Supabase projects. Until the preview backend is configured, pushes to `main` run validation only and report **Preview not deployed**. See [CI and deployment](docs/ci-cd.md) for required variables, environment secrets, branch protection and first-release prerequisites.

The workspace and side panel bundle [Bricolage Grotesque and Phosphor icons](THIRD_PARTY_NOTICES.md) locally. Only the Latin variable WOFF2 is preloaded; other character sets load as needed. Import individual SVGs via `packages/ui/icon.tsx` rather than loading an icon font or CDN. Only fingerprinted `/assets/` files get the long-lived cache policy.

1. Use an isolated Supabase project for each environment. [Configure the sender and Google client](docs/ci-cd.md#hosted-sign-in) before release. The release sets the site URL, callback and both **Confirm signup** and **Magic Link** templates to use the same [Passo Hours code email](supabase/templates/otp.html). Codes have six digits and expire in ten minutes. Review rate limits and enable only the intended test accounts.
2. The CI release applies files in `supabase/migrations` in order. Keep the private `hours` schema outside PostgREST's exposed schemas. The Worker must use a connection that owns these tables (RLS denies non-owners); do not use a browser credential for SQL. Back up the database before upgrades. The pilot assumes a dedicated Supabase project for Hours. Account deletion needs the server's transaction to be able to remove the matching `auth.users` row in that same database; if blocked, workspace deletion rolls back. Do not deploy this closure flow against an Auth project shared with unrelated apps.
3. For each GitHub environment, configure `DATABASE_URL` as a secret using its dedicated TLS Postgres URL, never a `VITE_` variable. Follow [CI and deployment](docs/ci-cd.md) for the other environment secrets and public repository variables.
4. To check local Worker packaging without deploying, provide non-sensitive `HOURS_DOMAIN`, `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` values and run `pnpm run deploy --env preview --dry-run`. The corresponding production packaging target is `--env production`. The normal hosted release is the GitHub workflow, not a local deploy.

MCP clients use `/mcp` with OAuth code + S256 PKCE and the full endpoint as `resource`. Consent picks individual tools; enabled writes execute immediately. Authorization codes expire in two minutes, access tokens in one hour. Reconnect after expiry. Use the same operation UUID and arguments on retries. No clients are registered by default.

## Boundaries

- One workspace per authenticated owner. [Relational storage](docs/implementation.md#workspace-storage) keeps entries, prices, invoices and receipts separate. The server serializes writes per owner and commits changes with their operation ledger entry. JSON export is not a database backup.
- Online only, with periodic refresh. No offline queue, Realtime, team roles, plan enforcement, custom branding, scheduled invoice slicing, server PDF delivery, FX, combined allocations or reversals yet. Current invoices reserve entire sessions. Shared project progress uses aggregate hours and estimates, and only issued descriptions appear under Tasks. No individual team identities are published.
- MCP covers a subset of commands; independent assistant interoperability, managed and self-hosted restore drills, hosted Supabase sign-in, Worker database connectivity, domain provisioning and accessibility release checks still need validation. Do not present the review drafts as effective policies.
