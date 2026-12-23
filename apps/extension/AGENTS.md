# Passo Hours Extension Guidelines

This app is the WXT Manifest V3 companion for Chrome. These guidelines
supplement the repository-level `AGENTS.md`.

## Structure and permissions

- The toolbar action opens Chrome's native side panel. Do not add content scripts,
  inspect the active page, inject UI or request host or tab permissions for the
  current workflow. The only production permission is `sidePanel`. Check the
  generated **production** manifest, not WXT's HMR manifest.
- Keep WXT configuration in `wxt.config.ts` and panel code in
  `entrypoints/sidepanel/`. Keep the manifest name, title and accessible product
  label **Passo Hours**. Do not edit `.wxt/` or `.output/`.
- Check the [WXT documentation](https://wxt.dev/guide/) and pinned Qwik v2
  runtime before changing entrypoints or packaging. Bundle all executable
  code locally, including the shared event dispatcher. Do not rely on inline
  scripts, remote code, `eval` or relaxed development CSP for production.

## Timer and pairing

- Reuse the shared `Timer` and appearance controls from `packages/ui`.
  Keep manual entries, billing, administration and reports in the web app.
  Opening, closing or reloading the panel must not change a running timer.
- Use only the paired origin's `/api/extension` endpoint. Require HTTPS except
  for the exact local workspace origins in `packages/contracts/local.ts`.
  Keep the pairing token out of URLs, logs, page contexts and analytics.
- Treat the server's timer as authoritative. Use start timestamps and current
  revisions, not a long-running background counter. Report a failed connection
  honestly. Do not claim an offline action was saved without durable storage.
- Keep the panel response limited to permitted project and rate choices,
  tracking data and personal appearance. Do not expose prices, client
  credentials or billing details. Clear stale views on expired or revoked access.

## Development and tests

- Use `pnpm dev --services extension` for WXT alone on port `5241`. Load
  `apps/extension/.output/chrome-mv3-dev` as an unpacked extension while it runs.
  Use `pnpm dev` when testing pairing with the local workspace.
- Run `pnpm --filter @hours/extension build` and load
  `apps/extension/.output/chrome-mv3` to check the packaged side panel. Verify
  actual clicks, not just initial rendering. Test both appearances and System.
- Run `pnpm check` and `pnpm test`. For changes to pairing, CSP, timer actions
  or shared Qwik startup, run `pnpm test:browser` with the web port free.
  Check start, panel reopen, web stop and revocation against the same workspace.
