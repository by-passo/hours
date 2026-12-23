---
name: merge
description: >-
  Merge the requested Passo Hours changes into the GitHub destination. Invoke
  only when the user explicitly requests merging or landing the change, not
  for review, preparation, passing checks, or skill installation.
disable-model-invocation: true
metadata:
  delta-action: land
---

# Merge Passo Hours

An explicit merge request, including `/merge`, authorizes this workflow for
the requested change. Proceed without asking for the same permission again.
Stop for unclear scope, unsafe operations or unmet requirements. Use
non-interactive commands; never force-push, bypass protections or deploy.

## Establish the destination and scope

1. Read `AGENTS.md` and nested instructions for affected paths. Inspect
   `git status --short --branch`, staged and unstaged diffs, untracked files,
   existing commits and any related PR. Identify only the requested changes.
   Preserve unrelated work, including staged changes. Isolate the candidate
   if necessary; never stage the whole checkout by default.
2. Verify `origin` points to `github.com/by-passo/hours`, not the `local`
   backlink. Check `gh auth status`, repository visibility and write access
   with `gh repo view by-passo/hours --json defaultBranchRef,viewerPermission,isPrivate`.
   Check applicable GitHub rulesets, branch protections, merge methods,
   signing, reviews, checks and queue requirements via the authenticated
   GitHub API. Distinguish absent rules from inaccessible settings. Stop
   for missing access, uncertain policy, unexpected publication scope or
   a default branch other than the intended `main`.
3. Inspect `git ls-remote --symref origin` and fetch `origin`. Only use the
   initial publication path if the remote is confirmed empty, `main` is
   intended and direct creation is allowed. A failed lookup or missing
   `main` in a populated repo is not an empty repo.
4. Otherwise reuse the matching PR branch or create a dedicated topic branch
   with the requested work based on `origin/main`. Inspect the complete
   difference from the base. Integrate newer base changes with
   `GIT_EDITOR=true git merge --no-edit origin/main` on the topic branch
   when allowed. Resolve conflicts automatically only when intent is clear
   and unrelated changes are preserved. Review resolutions, stage specific
   paths and finish with `GIT_EDITOR=true git merge --continue` if needed.
   Pause on ambiguous conflicts, unrelated histories or unsafe changes.

## Verify the candidate

Use Node 22.24+ and the pnpm pin in `package.json` (10.33.0). In each
checkout run `pnpm install --frozen-lockfile` (`AGENTS.md`, Commands;
`package.json`, `packageManager`; `pnpm-lock.yaml`). Do not relax the
lockfile or checks. Verify dependency changes include the pnpm lock update.

- Require a focused regression test for fixes. Run the narrowest relevant
  tests first, then `pnpm test` and `pnpm check` (`package.json`, scripts
  `test` and `check`; `vite.config.ts`). Check relevant failure paths and
  cross-surface behavior in `tests/service.test.ts`. Use synthetic data.
- For CLI changes start with `pnpm test:dev` (`package.json`, `test:dev`).
  For orchestration changes require real-terminal evidence for the menu,
  shortcuts, restart, interruption, quit and port release per
  `apps/dev-cli/AGENTS.md`; obtain missing manual results rather than
  hanging a non-interactive session. Check README and flags agree.
- For web, packaging or shared runtime changes run `pnpm build`
  (`package.json`, `build`). For web changes verify the affected browser
  flow. For database changes verify disposable PGlite and local Supabase
  Postgres behavior, including JSONB, and check ordered additive migrations
  (`apps/web/AGENTS.md`, `tests/service.test.ts`, `tests/browser.ts`).
- For the popup run `pnpm --filter @hours/extension build` unless covered
  by the full build (`package.json`, `build`; `apps/extension/package.json`,
  `build`). Inspect the production manifest and verify actual clicks in
  `apps/extension/.output/chrome-mv3` in light, dark and System modes
  (`apps/extension/AGENTS.md`).
- For browser behavior, pairing, CSP, timer actions or shared Qwik startup,
  run `pnpm test:browser` (`package.json`, `test:browser`; `tests/browser.ts`;
  `packages/contracts/local.ts`). Require Docker, free port 5240 and
  Playwright Chromium or a compatible executable via `CHROMIUM_PATH`.
  Verify affected journeys, including popup reopen, web stop and revocation
  where relevant. Keep services on loopback. Never kill another session,
  reset data, remove volumes or print credentials.
- For Worker packaging run only `pnpm run deploy --dry-run` with non-sensitive
  `HOURS_DOMAIN`, HTTPS `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`
  starting with `sb_publishable_`, and optional `MCP_CLIENTS` JSON
  (`package.json`, `deploy`; `deploy/cloudflare.ts`, argument and environment
  parsing). Never run a live deployment.

Review the resulting diff for secrets, private records, generated output
and unintended changes. If a prerequisite is unavailable, obtain verifiable
equivalent results for the exact candidate from a suitable environment or
stop. Never count a skipped required check as passing. Repeat affected
verification after any candidate change.

## Publish and finish

1. Stage only reviewed paths or hunks, inspect `git diff --cached` and
   `git diff --cached --check`, and commit as needed with `git commit -m`
   and a Conventional Commit title such as `fix(tracking): reject a stale stop`.
   Follow signing requirements. Verify the resulting commit includes only
   the intended, tested changes; exclude unrelated local edits from validation.
2. **Empty repository only:** prepare the initial root commit. Immediately
   recheck remote emptiness, creation permissions and all applicable checks
   for this commit. If any requirement needs an existing base or cannot be
   verified, stop. Otherwise `git push origin HEAD:refs/heads/main` without
   force. If the remote changed, reassess rather than overwriting it.
3. **Existing repository:** publish the topic branch with a normal
   `git push -u origin HEAD` from that named branch. Reuse the matching PR
   or use `gh pr create` with explicit `--base main`, `--head`, `--title`
   and `--body`. Use a Conventional Commit title. Describe behavior, affected
   apps and packages, migrations, environment requirements and actual checks;
   put paths, commands, variables and identifiers in backticks. Follow any
   current template and link relevant issues without inventing references.
4. Verify the PR base, head SHA, diff, mergeability, current approvals and
   every required check against applicable rules and GitHub check/status
   results for the exact head or required integration commit. Wait for
   pending checks. Missing, failing, stale or unverifiable checks block
   merging. Reassess after any head or base update. Never override review,
   CI or queue gates. If squash is not permitted and no mandatory queue
   dictates the strategy, stop for direction.
5. For an eligible PR use `gh pr merge "$pr" --squash --match-head-commit "$sha"`
   with the verified PR number and head SHA. If a merge queue is required,
   use its prescribed method without a competing strategy, verify required
   merge-group checks and wait for actual completion. Enqueueing is not
   success.
6. Fetch `origin/main`. For a PR verify GitHub reports `MERGED` into `main`
   for the expected head and obtain the resulting commit. For initial
   publication use the verified root SHA. Confirm the resulting commit is
   reachable with `git merge-base --is-ancestor "$result" origin/main`
   and verify the intended changes. Report the destination, commit, PR if
   applicable and checks run. If blocked before landing, state that the
   changes have not merged and why. If publication occurred but verification
   is inconclusive, report the uncertainty rather than retrying blindly.
