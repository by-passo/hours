import { component$, Fragment, useSignal } from "@qwik.dev/core";
import type { ClockifyHistory, ClockifyTime, Entry } from "../../../packages/contracts/index.ts";
import { overlappingTime, reviewable } from "../../../packages/import/overlaps.ts";
import { duration, taskText } from "../../../packages/tracking/index.ts";
import { money, target, type Send } from "../../../packages/ui/common.tsx";
import { StatusPill } from "../../../packages/ui/primitives.tsx";
import { ClockifyInvoices } from "./clockify-invoices.tsx";
import { choice, ImportTree, dateTime, timeLabel } from "./import-tree.tsx";
import { clientTree, count } from "./import-review.ts";

export function detail(name: string, value: string) {
  return (
    <div class="import-row">
      <span>{name}</span>
      <b>{value}</b>
    </div>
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
          {(row.task || row.memo) && <small>{taskText(row)}</small>}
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

type HistoryProps = { history: ClockifyHistory; entries: Entry[]; zone: string; send: Send };

const ArchivedHours = component$(({ history, entries, zone, send }: HistoryProps) => {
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
      <summary>Add time from history</summary>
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

export const ImportHistory = component$(
  ({ history, entries, zone, send, colors }: HistoryProps & { colors: Map<string, string> }) => {
    const open = useSignal(false);
    return (
      <details class="import-history" onToggle$={(_, el) => (open.value = el.open)}>
        <summary>Import history</summary>
        {open.value && (
          <Fragment key="archive">
            <h3>
              {history.source} · {count(history.batches.length, "batch", "batches")}
            </h3>
            <p>Archived amounts never create new debt. Summary totals stay out of your tracker. Times in {zone}.</p>
            <ImportTree
              key="history-tree"
              colors={colors}
              clients={clientTree([
                ...(history.clients ?? []),
                ...history.projects,
                ...history.time,
                ...history.invoices
              ])}
              zone={zone}
            />
            <ArchivedHours key="held" history={history} entries={entries} zone={zone} send={send} />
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
  }
);
