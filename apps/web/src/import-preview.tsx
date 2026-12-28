import { component$, Fragment, useSignal, useTask$ } from "@qwik.dev/core";
import type { ImportRow } from "../../../packages/contracts/index.ts";
import { duration } from "../../../packages/tracking/index.ts";
import { ArrowUpRight, Icon, User } from "../../../packages/ui/icon.tsx";
import { money } from "../../../packages/ui/money.ts";
import type { ImportCache, ImportDraft } from "./import-cache.ts";
import { ImportOverlaps } from "./import-overlaps.tsx";
import {
  clientTree,
  count,
  resolveOverlaps,
  rowKey,
  summarize,
  trackerSelection,
  type Conflicts,
  type Decisions,
  type OverlapGroup
} from "./import-review.ts";
import { ImportTree } from "./import-tree.tsx";
import "./import-preview.css";

type Props = {
  draft: ImportDraft;
  cache: ImportCache;
  rows: ImportRow[];
  conflicts: Conflicts;
  colors: Map<string, string>;
  groups: OverlapGroup[];
  skipped: number;
  zone: string;
  pending: boolean;
  confirm$: (selected: Set<string>, allowed: Set<string>, joinedOverlaps: [string, string][]) => Promise<void>;
};

export const ImportPreview = component$(
  ({ rows, conflicts, groups, colors, skipped, zone, pending, confirm$, draft, cache }: Props) => {
    const decisions = useSignal<Decisions>(() => draft.view?.decisions ?? new Map());
    const review = resolveOverlaps(groups, decisions.value);
    const { allowed } = review;
    const { clients, projects, entries, seconds, invoices, balances, eligible, explicit } = summarize(
      rows,
      conflicts,
      allowed
    );
    const branches = clientTree(rows, conflicts, allowed);
    // Seed once per batch, not on each workspace poll or disclosure change.
    const selected = useSignal(() => draft.view?.selected ?? new Set(eligible.map(rowKey)));
    const expanded = useSignal(() => draft.view?.expanded ?? new Set<string>());
    const dialog = useSignal<HTMLDialogElement>();
    const open = useSignal(false);
    useTask$(({ track }) => {
      const view = { selected: track(selected), expanded: track(expanded), decisions: track(decisions) };
      draft.view = view;
      void cache.remember(draft.id, view);
    });

    const tracker = trackerSelection(eligible, selected.value, groups);
    const { chosen } = tracker;
    const release = chosen.length;
    const unknown = chosen.filter((row) => row.billing === "unknown").length;
    const billingNote = unknown
      ? count(unknown, "selected entry has", "selected entries have") + " no billing status. "
      : "";
    function totals() {
      return (
        <dl class="import-totals">
          <div>
            <dt>Logged time</dt>
            <dd>{duration(seconds)}</dd>
          </div>
          <div aria-live="polite">
            <dt>To tracker · {count(release, "entry", "entries")}</dt>
            <dd>{duration(tracker.seconds)}</dd>
          </div>
          {!!invoices && (
            <div>
              <dt>Original balances</dt>
              {Array.from(balances, ([currency, value]) => (
                <dd key={currency}>
                  {money(value, currency)} {currency}
                </dd>
              ))}
            </div>
          )}
        </dl>
      );
    }

    return (
      <Fragment key="review">
        <div class="import-overview">
          <div class="import-tally">
            <span>
              {count(clients, "client")} · {count(projects, "project")} · {count(entries, "entry", "entries")} ·{" "}
              {count(invoices, "invoice")}
            </span>
            <button
              type="button"
              aria-haspopup="dialog"
              disabled={pending}
              onClick$={(_, button) => {
                button.focus({ preventScroll: true });
                open.value = true;
                dialog.value?.showModal();
              }}
            >
              Review details <Icon icon={ArrowUpRight} size={16} />
            </button>
          </div>
          <table aria-label="Import summary">
            <thead>
              <tr>
                <th scope="col">Client</th>
                <th scope="col">Time</th>
                <th scope="col">{invoices ? "Open balance" : "Currency"}</th>
              </tr>
            </thead>
            <tbody>
              {branches.slice(0, 5).map((client) => (
                <tr key={client.key}>
                  <th scope="row">
                    <Icon icon={User} size={16} /> {client.name}
                  </th>
                  <td>{client.seconds ? duration(client.seconds) : "—"}</td>
                  <td>
                    {client.invoices.length ? `${money(client.balance, client.currency)} ` : invoices ? "— " : ""}
                    {client.currency}
                  </td>
                </tr>
              ))}
              {branches.length > 5 && (
                <tr>
                  <th scope="row" colSpan={3}>
                    + {count(branches.length - 5, "more client", "more clients")}
                  </th>
                </tr>
              )}
            </tbody>
          </table>
          {totals()}
        </div>
        <dialog
          class="workspace-dialog import-details"
          ref={dialog}
          aria-label="Import details"
          closedBy="any"
          onClose$={() => (open.value = false)}
        >
          <header>
            <div>
              <h2>Import details</h2>
              <small>Select hours to add to your tracker for billing. Times in {zone}.</small>
            </div>
            <button class="primary" type="button" onClick$={() => dialog.value?.close()}>
              Done
            </button>
          </header>
          {open.value && (
            <ImportTree
              clients={branches}
              colors={colors}
              adjusted={tracker.adjusted}
              conflicts={conflicts}
              unresolved={review.unresolved}
              allowed={allowed}
              zone={zone}
              selection={selected}
              expansion={expanded}
              pending={pending}
            />
          )}
          {explicit.length > 0 && eligible.length > explicit.length && (
            <button type="button" class="import-marked" onClick$={() => (selected.value = new Set(explicit))}>
              Select only entries marked uninvoiced ({explicit.length})
            </button>
          )}
          {totals()}
        </dialog>
        {!!skipped && <small>{count(skipped, "duplicate")} skipped</small>}
        <small>
          We’ll match or create active clients and projects with rates. All records stay in private history. Imported
          invoices add no charges.
        </small>
        {!invoices && rows.some((r) => r.kind === "time" && r.invoiceNumber) && (
          <small>Some invoices were unavailable. Check the original records for balances.</small>
        )}
        {!!groups.length && (
          <ImportOverlaps
            groups={groups}
            colors={colors}
            zone={zone}
            pending={review.pending}
            busy={pending}
            decisions={decisions}
            selected={selected}
            allowed={allowed}
          />
        )}
        <div class="import-end">
          <small>
            {release ? `${billingNote}Only add your own uninvoiced hours.` : "No hours will be added to your tracker."}
          </small>
          <button
            type="button"
            class="primary"
            disabled={pending || review.pending > 0}
            onClick$={() => confirm$(selected.value, allowed, tracker.joinedOverlaps)}
          >
            {pending ? "Importing…" : release ? "Confirm unbilled hours & import" : "Confirm import"}
          </button>
        </div>
      </Fragment>
    );
  }
);
