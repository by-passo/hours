import { component$, Fragment, useSignal, useTask$ } from "@qwik.dev/core";
import type { ClockifyHistory, ClockifyTime, Entry, ImportRow } from "../../../packages/contracts/index.ts";
import { overlappingTime, reviewable } from "../../../packages/import/archive.ts";
import { duration } from "../../../packages/tracking/index.ts";
import { money, target, type Send } from "../../../packages/ui/common.tsx";
import { StatusPill } from "../../../packages/ui/primitives.tsx";
import { ClockifyInvoices } from "./clockify-invoices.tsx";
import { choice, ClockifyTree, dateTime, timeLabel } from "./clockify-tree.tsx";
import { breakdown, count, rowKey, summarize, type Conflicts } from "./import-review.ts";
import type { ImportCache, ImportDraft } from "./import-cache.ts";

export function detail(name: string, value: string) {
  return (
    <div class="import-row">
      <span>{name}</span>
      <b>{value}</b>
    </div>
  );
}

function Compare({ rows }: { rows: ImportRow[] }) {
  const groups = breakdown(rows);
  if (!groups.length) return null;
  return (
    <details>
      <summary>Compare by client</summary>
      <div class="import-scroll">
        {groups.map((group, index) => (
          <div class="import-row" key={index}>
            <span>{group.name}</span>
            <b>
              {group.seconds ? `${duration(group.seconds)} · ` : `${money(group.balance, group.currency)} of `}
              {group.missing ? "Amount unavailable" : money(group.amount, group.currency)} {group.currency}
            </b>
          </div>
        ))}
      </div>
    </details>
  );
}

function timeRecord(row: ClockifyTime, at: Intl.DateTimeFormat, checkbox?: ReturnType<typeof choice>, note?: string) {
  const Row = checkbox ? "label" : "div";
  return (
    <Row class="import-record">
      <span class="import-check">
        {checkbox}
        <span>
          {row.client} · {row.project}
          <small>
            {row.start !== undefined ? at.format(row.start * 1000) : "No dates"} · {duration(row.seconds)}
            {row.person && ` · ${row.person}`}
          </small>
          {(row.task || row.memo) && <small>{[row.task, row.memo].filter(Boolean).join(" · ")}</small>}
        </span>
      </span>
      <span>
        <StatusPill label={note ?? timeLabel(row)} tone={checkbox ? "info" : "neutral"} />
        <small>
          {row.price !== undefined && `${money(row.price, row.currency)}/h `}
          {row.currency}
          {row.invoiceNumber && ` · ${row.invoiceNumber}`}
        </small>
      </span>
    </Row>
  );
}

type ReviewProps = {
  draft: ImportDraft;
  cache: ImportCache;
  rows: ImportRow[];
  conflicts: Conflicts;
  skipped: number;
  zone: string;
  pending: boolean;
  confirm$: (selected: Set<string>) => Promise<void>;
};

function Overlaps({ rows, conflicts, zone }: Pick<ReviewProps, "rows" | "conflicts" | "zone">) {
  const format = dateTime(zone);
  const interval = (row: ClockifyTime | Entry) =>
    `${format.format(row.start! * 1000)} – ${row.end ? format.format(row.end * 1000) : "running"}`;
  return (
    <details class="import-conflicts">
      <summary>{count(conflicts.size, "overlapping entry", "overlapping entries")} · History only</summary>
      <p>These hours won’t be added to your tracker. Review them later in Invoices → Review held hours.</p>
      <div class="import-scroll">
        {rows.map((row) => {
          const other = conflicts.get(rowKey(row));
          if (!other || row.kind !== "time") return null;
          return (
            <div key={rowKey(row)}>
              <b>
                Row {row.line} · {row.client} / {row.project}
              </b>
              <small>{interval(row)}</small>
              <small>
                Overlaps {"kind" in other ? `row ${other.line} · ${other.project}` : "tracked time"} · {interval(other)}
              </small>
            </div>
          );
        })}
      </div>
    </details>
  );
}

export const ClockifyReview = component$(
  ({ rows, conflicts, skipped, zone, pending, confirm$, draft, cache }: ReviewProps) => {
    const { clients, projects, entries, seconds, invoices, balances, eligible, explicit } = summarize(rows, conflicts);
    // Seed once per batch, not on each workspace poll or disclosure change.
    const selected = useSignal(() => draft.view?.selected ?? new Set(eligible.map(rowKey)));
    const expanded = useSignal(() => draft.view?.expanded ?? new Set<string>());
    useTask$(({ track }) => {
      const view = { selected: track(selected), expanded: track(expanded) };
      draft.view = view;
      void cache.remember(draft.id, view);
    });
    const chosen = eligible.filter((row) => selected.value.has(rowKey(row)));
    const release = chosen.length;
    const unknown = chosen.filter((row) => row.billing === "unknown").length;
    return (
      <Fragment key="review">
        <div class="import-tally">
          {count(clients, "client")} · {count(projects, "project")} · {count(entries, "entry", "entries")} ·{" "}
          {count(invoices, "invoice")}
          {!!skipped && ` · ${count(skipped, "duplicate")} skipped`}
        </div>
        {!!eligible.length && (
          <small>All records will import. Only checked hours go to your tracker for billing.</small>
        )}
        {conflicts.size > 0 && <Overlaps rows={rows} conflicts={conflicts} zone={zone} />}
        <ClockifyTree
          key="tree"
          rows={rows}
          conflicts={conflicts}
          zone={zone}
          selection={selected}
          expansion={expanded}
          pending={pending}
        />
        {!!entries && detail(`Logged time · ${zone}`, duration(seconds))}
        {!!invoices &&
          detail("Original balances", Array.from(balances, ([c, value]) => `${money(value, c)} ${c}`).join(" · "))}
        <div class="import-audit">
          <Compare rows={rows} />
        </div>
        <small>
          Active clients and priced projects are matched or created. Invoice history stays private and doesn’t create
          new charges.
        </small>
        {!invoices && rows.some((r) => r.kind === "time" && r.invoiceNumber) && (
          <p>Some hours reference invoices that weren't available. Check dates, totals and balances in Clockify.</p>
        )}
        <div class="import-exception">
          <b aria-live="polite">
            {release
              ? `${count(release, "entry", "entries")} selected · ${duration(chosen.reduce((s, r) => s + r.seconds, 0))} to tracker`
              : eligible.length
                ? `${count(eligible.length, "entry", "entries")} held for review`
                : "No hours to release"}
          </b>
          <p>
            {!!unknown && (
              <strong>
                {count(unknown, "selected entry has", "selected entries have")} unconfirmed billing status.{" "}
              </strong>
            )}
            {release
              ? "Confirm only if all checked hours are yours and have never been invoiced."
              : eligible.length
                ? "All hours will stay in private history. You can review them later in Invoices."
                : "These records won’t add time to your tracker or create new charges."}
          </p>
          {explicit.length > 0 && (unknown > 0 || release < explicit.length) && (
            <button type="button" disabled={pending} onClick$={() => (selected.value = new Set(explicit))}>
              Only marked uninvoiced ({explicit.length})
            </button>
          )}
          {release > 0 && (
            <button type="button" disabled={pending} onClick$={() => (selected.value = new Set())}>
              Clear selection
            </button>
          )}
        </div>
        <div class="import-end">
          <button class="primary" disabled={pending} onClick$={() => confirm$(selected.value)}>
            {pending
              ? "Importing…"
              : unknown
                ? "Confirm unbilled time & import"
                : `Confirm import · ${release} to tracker`}
          </button>
        </div>
      </Fragment>
    );
  }
);

type HistoryProps = { history: ClockifyHistory; entries: Entry[]; zone: string; send: Send };

export const HeldHours = component$(({ history, entries, zone, send }: HistoryProps) => {
  const open = useSignal(false);
  const selection = useSignal(new Set<string>());
  const pending = useSignal(false);
  const held = history.time.filter((r) => !r.confirmed && reviewable(r));
  if (!held.length) return null;
  const conflicts = overlappingTime(held, entries);
  const tracked = (row: ClockifyTime) => {
    const other = conflicts.get(row);
    return other && !("kind" in other);
  };
  const explicit = held.filter((row) => row.billing === "unbilled" && !conflicts.has(row));
  const chosen = held.filter((r) => !tracked(r) && selection.value.has(r.id));
  const targets = chosen.map(target);
  const at = dateTime(zone);
  return (
    <details class="held-hours" onToggle$={(_, el) => (open.value = el.open)}>
      <summary>Review held hours ({held.length})</summary>
      {open.value && (
        <div class="stack">
          <p>
            Only release your own time that has never been invoiced. Selected entries will be added to your tracker for
            billing. Times in {zone}.
          </p>
          {(explicit.length > 0 || targets.length > 0) && (
            <button
              type="button"
              class="select-unbilled"
              disabled={pending.value}
              onClick$={() =>
                (selection.value = targets.length ? new Set() : new Set(explicit.slice(0, 500).map((row) => row.id)))
              }
            >
              {targets.length ? "Clear selection" : `Select ${Math.min(explicit.length, 500)} marked uninvoiced`}
            </button>
          )}
          <div class="import-scroll">
            {held.map((row) => {
              const otherSelected = chosen.some((r) => r.id !== row.id && r.start! < row.end! && r.end! > row.start!);
              const note = tracked(row)
                ? "Overlaps tracker"
                : otherSelected
                  ? "Overlaps selection"
                  : conflicts.has(row)
                    ? "Overlapping time"
                    : undefined;
              const checkbox = tracked(row) ? undefined : choice(selection, row.id, pending.value || otherSelected);
              return <div key={row.id}>{timeRecord(row, at, checkbox, note)}</div>;
            })}
          </div>
          {targets.length > 500 && <p role="alert">Release at most 500 entries at a time.</p>}
          <button
            type="button"
            disabled={!targets.length || targets.length > 500 || pending.value}
            onClick$={async () => {
              if (pending.value) return;
              pending.value = true;
              try {
                if (await send("confirm_unbilled", { entries: targets })) selection.value = new Set();
              } finally {
                pending.value = false;
              }
            }}
          >
            {targets.length === 1
              ? "I verified this entry is unbilled"
              : `I verified these ${targets.length} entries are unbilled`}{" "}
            · Release to tracker
          </button>
        </div>
      )}
    </details>
  );
});

export const ImportHistory = component$(({ history, entries, zone, send }: HistoryProps) => {
  const open = useSignal(false);
  return (
    <details class="import-history" onToggle$={(_, el) => (open.value = el.open)}>
      <summary>Import history</summary>
      {open.value && (
        <Fragment key="archive">
          <h3>
            {history.source} · {count(history.batches.length, "batch", "batches")}
          </h3>
          <p>Archived amounts never create new debt. Summary rows are not added to tracked hours. Times in {zone}.</p>
          <ClockifyTree
            key="history-tree"
            rows={[...(history.clients ?? []), ...history.projects, ...history.time, ...history.invoices]}
            zone={zone}
          />
          <Compare rows={[...history.time, ...history.invoices]} />
          <HeldHours key="held" history={history} entries={entries} zone={zone} send={send} />
          {(history.invoices.length > 0 || history.time.some((r) => r.invoiceNumber)) && (
            <details>
              <summary>Invoice history ({history.invoices.length})</summary>
              <ClockifyInvoices key="invoices" history={history} />
            </details>
          )}
        </Fragment>
      )}
    </details>
  );
});
