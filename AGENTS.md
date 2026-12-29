# Repository Guidelines

## Structure

- Before changing an app or package, read each applicable `AGENTS.md` from the
  repository root down to that directory. Nested instructions supplement these
  guidelines. For a change spanning the workspace and side panel, read both
  `apps/web/AGENTS.md` and `apps/extension/AGENTS.md`.
- This is the Passo Hours pnpm/Vite+ monorepo. Keep executable apps in `apps/`
  and shared product code in `packages/`. The current pilot has one workspace
  per authenticated owner. Do not assume the planned team roles exist.
- For product work, start with [the audit and current decisions](docs/roadmap.md).
  Use [the guide](docs/implementation.md) for behavior and architecture, the
  private prototype for layout and interactions, and [the principles](docs/principles.md)
  for product intent. Do not silently drop requirements or copy sample records.
- Record architecture decisions and their rationale in the guide. Distinguish
  current behavior from proposals. Update affected diagrams and roadmap entries
  in the same change, including evidence and remaining gaps.
- `apps/web` owns the Qwik v2 client, private portal, OAuth consent and the
  Cloudflare Worker serving the API and MCP. `apps/extension` owns the WXT
  Manifest V3 side panel. `apps/dev-cli` owns local service orchestration.
- Keep Zod schemas and shared types in `packages/contracts`, time transitions
  in `packages/tracking`, financial calculations in `packages/billing`, MCP
  discovery and tool mapping in `packages/mcp`, and shared Qwik controls,
  appearance and browser bootstrap in `packages/ui`.
- Before changing persistence, read the
  [workspace storage model and migration plan](docs/implementation.md#workspace-storage).
  Keep command read scopes and changed revisions in `apps/web/server/records.ts`
  aligned with domain transitions. `hours.workspaces` is a compatibility view
  for the previous Worker, not a write path for new code.
  Keep ordered SQL migrations under `supabase/migrations`. Add a new migration
  for deployed data rather than rewriting history. Keep Cloudflare deployment
  inputs in `deploy/cloudflare.ts` and Worker bindings in `wrangler.jsonc`.

## Commands

- Use Node 22.24+ and the pnpm version pinned in `package.json`. Run
  `pnpm install --frozen-lockfile` in each checkout. Update `pnpm-lock.yaml`
  with pnpm when dependencies change.
- Run `pnpm dev` for the startup menu, `pnpm dev --defaults` for both apps,
  or `pnpm dev --services web` / `pnpm dev --services extension` for one.
  Web starts local Supabase in Docker. The extension can run without Docker.
  Check for an existing dev session before starting another one.
- Use `pnpm supabase:start` and `pnpm supabase:stop` for the project stack.
  Do not reset the database, remove volumes or stop another session's
  services to resolve a port conflict. `pnpm supabase:status` prints secrets.
- Use `pnpm check` for Vite+ formatting, lint and type checks, `pnpm format`
  for formatting and `pnpm build` to bundle web and extension. Review the
  resulting diff; do not edit generated build output.
- Test Worker packaging with `pnpm run deploy --env preview --dry-run` using
  non-sensitive configuration. GitHub Actions is the normal release path;
  see `docs/ci-cd.md`. A real deploy changes a Cloudflare Worker and domain;
  confirm the target and approval first.

## Time and billing

- Route mutations through the same server command path for web, side panel and
  authorized MCP calls. Check access on every request, including retries.
  Keep operation IDs stable across retries and check revisions before writes.
- Keep timestamps and durations in integer seconds and money in minor units.
  Preserve historical prices. Sum seconds at a price before rounding a line.
  Never combine currencies, or add estimates or private drafts to debt.
- Preserve one running timer, atomic switches, invoice reservations, monthly
  numbering across clients, issued identities and receipt history. Consider
  already persisted workspaces and replay results for every schema change.
- Recording a payment acknowledges external funds. Do not mark an invoice paid
  from a click, or expose client links, private memos or payment destinations
  in assistant output.

## Code style and comments

- Use strict TypeScript ESM and explicit `.ts` / `.tsx` imports. Keep modules
  focused, use descriptive kebab-case filenames and pass dependencies explicitly
  at database, process and network boundaries.
- Treat `vite.config.ts` as the repository-wide style and check configuration.
  Use Vite+ rather than adding a second formatter, linter or test runner.
  Fix issues locally rather than relaxing repository-wide checks.
- Preserve useful comments. Explain non-obvious constraints, especially where
  a change could silently alter a balance, leak data or interrupt tracking.

## Tests

- Start bug fixes with a focused regression test. Use `vite-plus/test` and
  `*.test.ts` beside the code for isolated behavior. Keep cross-surface service
  scenarios in `tests/service.test.ts` and browser journeys in `tests/browser.ts`.
- Run the narrowest relevant tests, then `pnpm test` and `pnpm check`. Use
  `pnpm build` for packaging or shared runtime changes. Use `pnpm test:browser`
  for browser behavior; it needs Docker, Chromium and the web port free.
- Include failure paths: revoked access, stale revisions, duplicate requests,
  isolation between owners and separation of draft and published fields.
  Never use real client records or production credentials as fixtures.

## Commits and pull requests

- Use Conventional Commits with a lowercase imperative description, for
  example `fix(tracking): reject a stale stop`.
- Describe behavior changes, affected apps and packages, data migrations,
  environment requirements and the checks actually run. Put paths, commands,
  variables and identifiers in backticks.

## Security and configuration

- Keep secrets out of source, generated assets, logs and diagnostics.
  `VITE_` variables are public. Set `DATABASE_URL` as a Worker secret, never
  a client variable. Keep the `hours` schema private and review RLS and the
  Worker database role when changing access.
- Local owner mode bypasses sign-in. Keep the workspace, database, Studio and
  Mailpit on loopback. Do not expose the local stack over a tunnel or LAN.
- Keep private routes out of analytics and indexing. Do not publish prototype
  data, unapproved legal drafts or claims for features not yet validated.
