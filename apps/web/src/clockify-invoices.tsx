import { component$, useSignal } from "@qwik.dev/core";
import type { ClockifyHistory } from "../../../packages/contracts/index.ts";
import { money } from "../../../packages/ui/common.tsx";
import { StatusPill } from "../../../packages/ui/primitives.tsx";
import { duration } from "../../../packages/tracking/index.ts";
import { clockifyBills } from "./invoice-overview.ts";
import { count } from "./import-review.ts";

export const ClockifyInvoices = component$(({ history }: { history: ClockifyHistory }) => {
  const query = useSignal("");
  const search = query.value.toLowerCase().trim();
  const bills = clockifyBills(history);
  const matches = bills.filter(({ number, client, currency, invoice }) =>
    [number, client, currency, invoice?.issued, invoice?.status].some((s) => s?.toLowerCase().includes(search))
  );
  const detailed = history.time.filter((r) => r.start !== undefined).length;
  const summaries = history.time.length - detailed;
  const references = bills.length - history.invoices.length;
  return (
    <div class="stack clockify-bills">
      <div class="row">
        <div>
          <h2>Invoice history</h2>
          <small>
            {count(detailed, "detailed entry", "detailed entries")} · {count(summaries, "summary row")} ·{" "}
            {count(history.invoices.length, "invoice")}
          </small>
        </div>
        <StatusPill label="Private" />
      </div>
      {history.invoices.length > 0 && (
        <p>Balances reflect the original import. They don’t affect what clients owe in Passo Hours.</p>
      )}
      {bills.length > 1 && (
        <label>
          Search history
          <input
            type="search"
            placeholder="Invoice ID, client, date or status"
            value={query.value}
            onInput$={(_, el) => (query.value = el.value)}
          />
        </label>
      )}
      {search && matches.length === 0 && <p>No matching invoices.</p>}
      {matches.length > 0 && (
        <div class="clockify-bill-list">
          {matches.map(({ client, number, currency, seconds, invoice }) => {
            return (
              <div class="row" key={JSON.stringify([client, number, currency, invoice?.sourceId])}>
                <StatusPill label={invoice?.status ?? "Reference only"} tone={invoice ? "neutral" : "info"} />
                <div class="invoice-name">
                  <strong>{number}</strong>
                  <small>
                    {client} · {currency}
                    {invoice && ` · ${invoice.issued}`}
                    {seconds ? ` · ${duration(seconds)} linked` : ""}
                  </small>
                </div>
                {invoice && (
                  <div>
                    <strong>
                      {money(invoice.total, currency)} {currency}
                    </strong>
                    <small>{money(invoice.balance, currency)} remaining</small>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {(!history.invoices.length || references > 0) && (
        <p>
          {references ? "Some entries only include invoice references." : "No invoice records were imported."} Check
          your original records for balances.
        </p>
      )}
    </div>
  );
});
