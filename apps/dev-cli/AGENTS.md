# Development CLI Guidelines

This app is the host-side TypeScript orchestrator for Passo Hours local
development. It supplements the repository-level `AGENTS.md`.

## Structure

- Keep `src/main.ts` as the executable bootstrap. Put flag parsing, dispatch,
  cancellation and exit codes in `src/cli/`. Node runs the TypeScript directly;
  use erasable syntax and explicit import extensions.
- Keep the development workflow and prompts in `src/commands/`. Commands can
  depend on runtime, terminal and lifecycle modules, not the other way around.
- Keep process groups, port checks and readiness in `src/runtime/apps.ts`.
  Keep Docker networking, migrations and local Supabase configuration in
  `src/runtime/supabase.ts`. The browser harness uses that same startup path.
- Keep raw input in `src/lifecycle/` and reusable presentation in `src/terminal/`.
  Do not let Vite+ or WXT compete with the session for terminal input.

## Clack and live terminal output

- Check the [Clack prompts documentation](https://bomb.sh/docs/clack/packages/prompts/)
  and installed types before changing input, redraw or cancellation behavior.
  Use `@clack/prompts` for selections and static panels. Check `isCancel()`
  for every prompt. Return through normal cleanup rather than `process.exit()`.
- Keep startup, help text, direct flags and the README aligned. Auto-start
  only on an idle menu. Non-TTY runs must not wait for input or emit redraws.
- Route app logs through one terminal view. Keep controls below the logs and
  buffer output while Clack owns the terminal. Always release raw mode,
  listeners and timers on completion, cancellation, errors and signals.

## Runtime and shutdown

- Use `packages/contracts/local.ts` for the web and WXT addresses. Check only
  selected ports and wait for each child’s own readiness message. Never kill an
  existing listener to make a port available.
- Web implies Supabase; WXT alone must work without Docker. Keep the loopback
  bridge and use the pinned CLI. Keep raw Supabase output, database URLs,
  publishable keys and credentials out of logs and diagnostic output.
- Stop the owned app process groups and await shutdown before restarting.
  Leave other apps alone during selective restart. Keep Supabase running
  unless explicitly asked to stop it; never delete volumes during cleanup.
  Do not expose the local owner bypass via a tunnel or wildcard host.

## Development and tests

- Start with `pnpm test:dev`, then run `pnpm check`. Keep focused tests
  beside the CLI modules. Cover service dependencies, prompt cancellation,
  TTY and piped output, failed launches, shutdown and descendant cleanup.
- For orchestration changes, exercise the interactive menu and shortcuts in
  a real terminal. Confirm port release after restart, quit and interruption.
  Avoid disrupting a running developer session to run a smoke test.
