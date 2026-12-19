# Passo Hours Web Guidelines

This app owns the workspace, client portal, authorization flow and Worker.
These guidelines supplement the repository-level `AGENTS.md`.

## Structure

- Keep `src/start.ts` for startup and `src/main.tsx` focused on sign-in,
  navigation and application state. Keep tracking and projects in `src/work.tsx`,
  invoices and the portal in `src/invoices.tsx`, and issuer settings, grants
  and consent in `src/settings.tsx`. Extract focused components as features grow.
- Keep `server/worker.ts` responsible for the canonical origin and static/API
  routing. `server/supabase.ts` connects Auth and Postgres. `server/api.ts`
  resolves each request's authority. `server/service.ts` loads the workspace
  and executes commands within the transaction. Keep domain rules shared.

## Qwik v2 client

- Check the [Qwik v2 documentation](https://next.qwik.dev/docs/) and pinned
  runtime before changing event handling, lifecycle or build configuration.
  This app renders on the client. Keep `packages/ui/start.ts` loaded before
  the main module so production builds retain Qwik's local event dispatcher.
- Use signals for reactive state and derive presentation from current records.
  Keep browser-only work out of server modules. Give new timers, subscriptions
  and event listeners a clear lifetime and dispose of them on teardown.
- Polling is not offline sync. Do not let an older response overwrite a new
  edit. Surface failed writes without claiming they were saved. Compute elapsed
  time from timestamps, not callback counts.

## Workspace and client access

- The local development bypass belongs only in the loopback Vite middleware.
  Keep `HOURS_LOCAL_AUTH=1` usable for testing email sign-in via Mailpit.
  Never fall back to a local actor in the Worker or trust an owner ID from a client.
- Keep member, portal, extension and MCP credentials separate. Resolve grant
  kind, audience, expiry and permitted actions before accessing records.
  Issuance and receipt tools execute immediately under those checks.
- Portal responses must contain only published data for the selected client.
  Review the serialized response, not just what the component renders.
  Preserve revocation on already-open pages and keep tokens out of queries.
- Use the browser's local day for tracking views and the issuer's IANA zone
  for billing dates and counters. Preserve the generated prefix default and
  existing printed invoice numbers when changing issuer settings.

## UI and accessibility

- Reuse `packages/ui` for shared controls, colors and appearance. Use the full
  product name **Passo Hours**. Keep issuer identity distinct from the viewer's
  System, Light or Dark preference. Portal appearance is local to that visitor.
- Label controls and provide keyboard equivalents for pointer interactions.
  Verify narrow layouts, visible focus and text contrast in both modes,
  including onboarding headings, project colors and the dark portal.

## Development and tests

- Use `pnpm dev --services web`. The workspace origin comes from
  `packages/contracts/local.ts`; align Supabase Auth redirects if it changes.
- Run `pnpm test` for service behavior. For database changes, check both
  disposable PGlite tests and the local Postgres path: the drivers differ
  in JSONB parameter handling.
- Run `pnpm check`, `pnpm build` and the relevant browser flow. Use
  `pnpm test:browser` with the dev web server stopped for the cross-app
  email, timer, invoice, receipt and portal workflow.
