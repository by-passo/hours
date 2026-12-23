import { component$, Fragment, useSignal, type Signal } from "@qwik.dev/core";
import { requireValid, type Workspace } from "../../../packages/contracts/index.ts";
import type { ImportCache, ImportDraft } from "./import-cache.ts";
import type { Send } from "../../../packages/ui/common.tsx";
import { ArrowLeft, ArrowRight, Icon } from "../../../packages/ui/icon.tsx";
import { changeStep } from "./setup-motion.ts";
import { ClockifyConnect } from "./clockify-connect.tsx";
import { keyGuide } from "./clockify-guides.ts";
import { ClockifyReview, detail, ImportHistory } from "./clockify-review.tsx";
import { confirmedRows, count, previewBatch, summarize } from "./import-review.ts";
import "./clockify.css";

type Props = {
  w: Workspace;
  draft: Signal<ImportDraft | undefined>;
  cache: ImportCache;
  send: Send;
  openInvoices$: () => void;
  onboarding: boolean;
  back$: () => void;
};

type Receipt = {
  records: number;
  released: number;
  held: number;
  skipped: number;
  entries: number;
  invoices: number;
};

export const ClockifyImport = component$(({ w, draft, cache, send, openInvoices$, onboarding, back$ }: Props) => {
  const receipt = useSignal<Receipt>();
  const busy = useSignal(false);
  const reading = useSignal(false);
  const retry = useSignal<{ selection: Set<string>; id: string }>();
  const snapshot = draft.value?.preview;
  const result = receipt.value;
  const zone = w.issuer.zone;
  const { rows, skipped, remaining, error, conflicts } = previewBatch(snapshot, w);

  async function confirm(selected: Set<string>) {
    if (!snapshot || result || busy.value || !rows.length) return;
    busy.value = true;
    try {
      const records = confirmedRows(rows, selected, conflicts);
      if (retry.value?.selection !== selected) retry.value = { selection: selected, id: crypto.randomUUID() };
      const input = { source: snapshot.source, account: snapshot.account, rows: records };
      if (!(await send("import_clockify", input, retry.value.id))) return;
      const released = records.filter((r) => r.kind === "time" && r.confirmed).length;
      const { entries, invoices, eligible } = summarize(rows);
      const next = remaining.length
        ? {
            id: crypto.randomUUID(),
            savedAt: Date.now(),
            source: draft.value!.source,
            preview: { ...snapshot, rows: remaining }
          }
        : undefined;
      await cache.replace(next);
      changeStep(() => {
        receipt.value = {
          records: records.length,
          released,
          held: eligible.length - released,
          entries,
          invoices,
          skipped
        };
        draft.value = next;
        retry.value = undefined;
      });
    } finally {
      busy.value = false;
    }
  }

  return (
    <section class={onboarding ? "clockify" : "clockify import-card"}>
      <div class="import-stage">
        <button
          class="import-back"
          disabled={busy.value}
          onClick$={() => {
            if (result) changeStep(() => (receipt.value = undefined), true);
            else back$();
          }}
        >
          <Icon icon={ArrowLeft} size={15} />
          {result ? (snapshot ? "Continue" : "Import more") : "Back"}
        </button>
        {draft.value && !reading.value && (
          <button
            class="import-discard"
            disabled={busy.value}
            onClick$={async () => {
              if (
                !window.confirm(
                  "Discard this preview and start over? Previously confirmed records will stay in Passo Hours."
                )
              )
                return;
              busy.value = true;
              await cache.replace();
              draft.value = undefined;
              busy.value = false;
              back$();
            }}
          >
            Discard preview
          </button>
        )}
        <span>Step {result ? 3 : snapshot ? 2 : 1} of 3</span>
      </div>
      {!snapshot && !result ? (
        <Fragment key="connect">
          <h1 tabIndex={-1}>
            {reading.value ? "Reading Clockify" : draft.value ? "Resume your import" : "Move from Clockify"}
          </h1>
          <ClockifyConnect
            key="key"
            reading={reading}
            resume={draft.value?.source}
            previousRegion={draft.value?.source.account.region ?? w.clockify?.account?.region}
            checkpoint$={async (source) => {
              const previous = draft.value;
              if (previous) {
                const account = previous.source.account;
                requireValid(
                  account.workspaceId === source.account.workspaceId &&
                    account.userId === source.account.userId &&
                    account.region === source.account.region,
                  "This key doesn’t match the saved Clockify account and workspace. Use the original account or discard the preview."
                );
                return cache.pages(previous.id);
              }
              const paused = { id: crypto.randomUUID(), savedAt: Date.now(), source };
              draft.value = paused;
              await cache.replace(paused);
              return cache.pages(paused.id);
            }}
            preview$={async (value) => {
              const complete = { ...draft.value!, preview: value };
              await cache.replace(complete);
              changeStep(() => (draft.value = complete));
            }}
          />
        </Fragment>
      ) : result ? (
        <Fragment key="complete">
          <h1 tabIndex={-1}>{snapshot ? "Batch imported" : "Import complete"}</h1>
          <p role="status">
            Imported {count(result.records, "record")} · {result.released} released to tracker
          </p>
          <div class="import-preview">
            {detail("Clockify workspace", w.clockify?.source ?? "")}
            {detail("Detailed time", count(result.entries, "entry", "entries"))}
            {detail("Invoice history", count(result.invoices, "invoice"))}
            {detail("Held for review", String(result.held))}
            {detail("Duplicates skipped", String(result.skipped))}
            {detail("History visibility", "Private")}
          </div>
          <small>No invoices were created or sent. Your balances are unchanged.</small>
          <div class="import-end">
            {snapshot ? (
              <button class="primary" onClick$={() => changeStep(() => (receipt.value = undefined))}>
                Review next batch <Icon icon={ArrowRight} />
              </button>
            ) : (
              <button class="primary" onClick$={() => openInvoices$()}>
                Open invoices <Icon icon={ArrowRight} />
              </button>
            )}
          </div>
        </Fragment>
      ) : (
        snapshot && (
          <Fragment key="preview">
            <h1 tabIndex={-1}>Review your import</h1>
            <div class="clockify-source">
              <p>
                <strong>{snapshot.source}</strong> · {snapshot.user} · {zone}
              </p>
              <small>
                Key discarded. You can now delete it in{" "}
                <a href={keyGuide.url} target="_blank" rel="noopener noreferrer">
                  Clockify preferences
                </a>
                .
              </small>
              {snapshot.warnings.map((warning, i) => (
                <small key={i}>{warning}</small>
              ))}
              {!!remaining.length && (
                <p>
                  Review these {rows.length} records first. The remaining {remaining.length} will need a separate
                  confirmation.
                </p>
              )}
            </div>
            {error ? (
              <div role="alert">{error}</div>
            ) : rows.length ? (
              <ClockifyReview
                key={draft.value!.id}
                draft={draft.value!}
                cache={cache}
                rows={rows}
                conflicts={conflicts}
                skipped={skipped}
                zone={zone}
                pending={busy.value}
                confirm$={confirm}
              />
            ) : (
              <p role="status">
                {skipped
                  ? `0 new rows · ${count(skipped, "duplicate")} skipped`
                  : "No records found in this workspace."}
              </p>
            )}
          </Fragment>
        )
      )}
      {(!snapshot || result) && !reading.value && w.clockify && (
        <ImportHistory key="history" history={w.clockify} entries={w.entries} zone={zone} send={send} />
      )}
    </section>
  );
});
