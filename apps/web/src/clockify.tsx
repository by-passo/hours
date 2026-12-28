import { component$, Fragment, useSignal, type Signal } from "@qwik.dev/core";
import { requireValid } from "../../../packages/contracts/index.ts";
import type { Member } from "./settings.tsx";
import { projectColors } from "../../../packages/import/project-colors.ts";
import { preparePdfs } from "../../../packages/import/clockify-pdf.ts";
import type { ImportCache, ImportDraft } from "./import-cache.ts";
import type { Send } from "../../../packages/ui/common.tsx";
import { ArrowLeft, ArrowRight, Icon } from "../../../packages/ui/icon.tsx";
import { changeStep } from "./setup-motion.ts";
import { ClockifyConnect } from "./clockify-connect.tsx";
import { keyGuide } from "./clockify-guides.ts";
import { detail, ImportHistory } from "./clockify-history.tsx";
import { ImportPreview } from "./import-preview.tsx";
import { confirmedRows, count, previewBatch, rowKey, summarize } from "./import-review.ts";
import "./clockify.css";

type Props = {
  w: Member;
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
  historyOnly: number;
  skipped: number;
  entries: number;
  invoices: number;
  pdfs: number;
};

export const ClockifyImport = component$((props: Props) => {
  const { w, draft, cache, send, openInvoices$, onboarding, back$ } = props;
  const receipt = useSignal<Receipt>();
  const busy = useSignal(false);
  const reading = useSignal(false);
  const fileError = useSignal("");
  const retry = useSignal<{ choices: string; id: string }>();
  const snapshot = draft.value?.preview;
  const result = receipt.value;
  const zone = w.issuer.zone;
  const { rows, skipped, remaining, pdfs, remainingPdfs, error, conflicts, groups, colors } = previewBatch(snapshot, w);
  const files = new Set(pdfs.map((file) => file.sourceId));

  async function confirm(selected: Set<string>, allowed: Set<string>, joinedOverlaps: [string, string][]) {
    if (!snapshot || result || busy.value || (!rows.length && !pdfs.length)) return;
    busy.value = true;
    fileError.value = "";
    try {
      const documents = await preparePdfs(pdfs).catch(() => undefined);
      if (!documents) {
        fileError.value = "Couldn’t read the saved PDFs. Retry or discard this preview and start over.";
        return;
      }
      const records = confirmedRows(rows, selected, conflicts, allowed);
      const reviewedOverlaps = records.flatMap((r) =>
        r.kind === "time" && r.confirmed && r.sourceId && allowed.has(rowKey(r)) ? [r.sourceId] : []
      );
      const choices = JSON.stringify([
        records.map((r) => [rowKey(r), r.kind === "time" && r.confirmed]),
        pdfs.map((file) => file.sourceId),
        reviewedOverlaps,
        joinedOverlaps
      ]);
      if (retry.value?.choices !== choices) retry.value = { choices, id: crypto.randomUUID() };
      const input = {
        source: snapshot.source,
        account: snapshot.account,
        rows: records,
        pdfs: documents,
        reviewedOverlaps,
        joinedOverlaps
      };
      if (!(await send("import_clockify", input, retry.value.id))) return;
      const released = records.filter((r) => r.kind === "time" && r.confirmed).length;
      const { entries, invoices } = summarize(rows);
      const next =
        remaining.length || remainingPdfs.length
          ? {
              id: crypto.randomUUID(),
              savedAt: Date.now(),
              source: draft.value!.source,
              preview: { ...snapshot, rows: remaining, pdfs: remainingPdfs }
            }
          : undefined;
      await cache.replace(next);
      changeStep(() => {
        receipt.value = {
          records: records.length,
          released,
          historyOnly: entries - released,
          entries,
          invoices,
          pdfs: pdfs.length,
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
            archive={
              w.clockify?.account && {
                account: w.clockify.account,
                savedIds: w.invoicePdfIds ?? []
              }
            }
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
            {result.records
              ? `Imported ${count(result.records, "record")} · ${result.released} added to your tracker`
              : `Saved ${count(result.pdfs, "PDF")} with your historical invoices.`}
          </p>
          <div class="import-preview">
            {detail("Clockify workspace", w.clockify?.source ?? "")}
            {!!result.records && detail("Detailed time", count(result.entries, "entry", "entries"))}
            {!!result.records && detail("Invoice history", count(result.invoices, "invoice"))}
            {!!result.pdfs && detail("Invoice PDFs", count(result.pdfs, "private copy", "private copies"))}
            {!!result.records && detail("Time kept in history only", count(result.historyOnly, "entry", "entries"))}
            {!!result.skipped && detail("Duplicates skipped", String(result.skipped))}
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
              {fileError.value && <p role="alert">{fileError.value}</p>}
              {!!pdfs.length && !!rows.length && (
                <small>
                  {count(pdfs.length, "invoice PDF")} ready to save. You can download private copies from Invoices.
                </small>
              )}
              {!!(remaining.length || remainingPdfs.length) && (
                <p>This import needs more than one batch. You’ll review the next batch after confirming this one.</p>
              )}
            </div>
            {error ? (
              <div role="alert">{error}</div>
            ) : rows.length ? (
              <ImportPreview
                key={draft.value!.id}
                draft={draft.value!}
                cache={cache}
                rows={rows}
                conflicts={conflicts}
                groups={groups}
                colors={colors}
                skipped={skipped}
                zone={zone}
                pending={busy.value}
                confirm$={confirm}
              />
            ) : pdfs.length ? (
              <Fragment key="files">
                <div class="clockify-bill-list" role="list" aria-label="Invoice PDFs to save">
                  {w.clockify?.invoices.map(
                    (invoice) =>
                      invoice.sourceId &&
                      files.has(invoice.sourceId) && (
                        <div key={invoice.sourceId} class="row" role="listitem">
                          <strong>
                            {invoice.number} · {invoice.client}
                          </strong>
                          <span>{invoice.issued}</span>
                        </div>
                      )
                  )}
                </div>
                <small>These copies will be private. Your time and balances will stay the same.</small>
                <div class="import-end">
                  <button class="primary" disabled={busy.value} onClick$={() => confirm(new Set(), new Set(), [])}>
                    {busy.value ? "Importing…" : "Confirm import"}
                  </button>
                </div>
              </Fragment>
            ) : (
              <p role="status">
                {skipped
                  ? `0 new records · ${count(skipped, "duplicate")} skipped`
                  : "No records found in this workspace."}
              </p>
            )}
          </Fragment>
        )
      )}
      {(!snapshot || result) && !reading.value && w.clockify && (
        <ImportHistory
          key="history"
          colors={projectColors(w, [])}
          history={w.clockify}
          entries={w.entries}
          zone={zone}
          send={send}
        />
      )}
    </section>
  );
});
