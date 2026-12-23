# CI and deployment

The intended promotion path is a feature branch → pull request → `main` (**preview**) → pull request from `main` → `production` (**production**). GitHub Actions deploys only after validation succeeds. No repository branch, GitHub setting, Cloudflare Worker, DNS record or hosted Supabase project is created by adding these files.

| Workflow                | Trigger                        | Behavior                                                                                                              |
| ----------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Pull Request Validation | PR into `main` or `production` | Runs the reusable checks with non-secret placeholder configuration. It does not deploy or receive deployment secrets. |
| Deploy Preview          | Push to `main`                 | Runs the checks with preview public configuration, then migrates and deploys preview.                                 |
| Deploy Production       | Push to `production`           | Runs the checks with production public configuration, then migrates and deploys production.                           |

Validation runs formatting, lint and types; unit and service tests; the local Supabase/Chromium cross-app journey and focused browser checks; and the web and extension builds. The built Worker and web assets also run locally in Chromium with a synthetic unauthenticated API check. A single **All checks** job fails unless every validation job succeeds.

For a branch release, the target-specific web and Worker build is uploaded with its commit, public build configuration and file checksums. The release verifies these before applying migrations and deploys the verified Worker bundle and web assets without rebuilding them. This is not a hosted integration test: hosted Auth, email, DNS, database connectivity, MCP and portal behavior still require a separately approved rehearsal.

## Required GitHub setup

1. Create the `preview` and `production` GitHub environments. Restrict each to its corresponding branch (`main` or `production`), respectively. Their secrets must be independent. Environment reviewer approvals are optional; the intended routine path is automatic after protected-branch validation.
2. Configure GitHub branch rules for **both** `main` and `production`: require a pull request, require the PR's **All checks** status, block direct pushes and force pushes, and apply the rules to administrators where appropriate. Workflow files alone cannot enforce these settings. After the first PR, use the exact check name GitHub displays for the reusable **All checks** job.
3. Create two dedicated Supabase projects and two distinct hostnames in a Cloudflare-managed zone. Configure their Auth site URLs, redirect allowlists, six-digit email templates and delivery separately, following [README](../README.md#cloudflare-and-supabase). The workflow applies database migrations; it does **not** configure hosted Auth, email or Google sign-in.
4. Add the following **repository variables** (not secrets). Both environments' domain, project reference and URL must be present even for a preview release so the isolation check can compare them. Current validation supports standard `https://<project-ref>.supabase.co` URLs, not Supabase custom API domains.

| Variable                                                                                               | Purpose                                                                                                                   |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `PREVIEW_DOMAIN`, `PRODUCTION_DOMAIN`                                                                  | Different bare hostnames in a Cloudflare zone.                                                                            |
| `PREVIEW_SUPABASE_PROJECT_REF`, `PRODUCTION_SUPABASE_PROJECT_REF`                                      | Different Supabase project references, each 20 lowercase letters.                                                         |
| `PREVIEW_SUPABASE_URL`, `PRODUCTION_SUPABASE_URL`                                                      | HTTPS API origin matching each respective project reference.                                                              |
| `PREVIEW_SUPABASE_PUBLISHABLE_KEY`, `PRODUCTION_SUPABASE_PUBLISHABLE_KEY`                              | Public browser keys, beginning with `sb_publishable_`.                                                                    |
| `CLOUDFLARE_ACCOUNT_ID`                                                                                | Cloudflare account containing the Workers and zone.                                                                       |
| `PREVIEW_UMAMI_URL`, `PREVIEW_UMAMI_WEBSITE_ID`, `PRODUCTION_UMAMI_URL`, `PRODUCTION_UMAMI_WEBSITE_ID` | Optional public analytics configuration. Analytics remains opt-in; leave both values empty for a target until configured. |
| `PREVIEW_MCP_CLIENTS`, `PRODUCTION_MCP_CLIENTS`                                                        | Optional JSON maps of public MCP client IDs to exact HTTPS callback URLs; defaults to `{}`.                               |

5. In **each GitHub environment**, add `DATABASE_URL`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` and `CLOUDFLARE_API_TOKEN` as **secrets**, not variables or committed files. Use a direct or pooled TLS Postgres URL for that environment's project. The Worker connection must own the private `hours` schema and be able to handle the account-deletion transaction, so use a dedicated Hours project, not an Auth project shared with other apps. Scope Cloudflare tokens to the intended account, Worker deployment and custom-domain permissions.

The release checks the Worker database URL against the selected Supabase project reference, both project references and domains against each other, and the selected API URL against its reference. It fails before migrations when configuration is missing or mismatched. Secrets are scoped to the release steps. Wrangler receives the database URL through a mode-0600 file in the runner's temporary directory, removed after the command; it is never put in the source tree or artifact.

## Operational boundaries

- GitHub Actions is the normal release path. The local `pnpm run deploy --env preview --dry-run` command is for packaging checks with placeholder public inputs; it does not deploy. Real deployment through the CLI is a recovery action requiring explicit target approval.
- Releases are serialized per environment. Migrations run before the Worker; a later deployment failure can leave the database ahead of the app. Inspect the run and make an approved forward fix rather than assuming an automatic rollback.
- Configure and test database backups and an independent restore before relying on real billing records. A persistent database and the app's JSON export are not verified backups.
- The preview application still needs appropriate access controls and non-production data. The local development owner has no sign-in and must never be exposed to a network or treated as a private account.
- Create and protect remote branches, enter variables and secrets, authorize the first preview and production releases, and verify hosted behavior separately. None of those external setup steps has been performed by this repository change.
