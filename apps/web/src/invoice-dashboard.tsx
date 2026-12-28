import { component$, Fragment, useSignal, type Signal } from "@qwik.dev/core";
import type { Invoice } from "../../../packages/contracts/index.ts";
import { duration } from "../../../packages/tracking/index.ts";
import { money } from "../../../packages/ui/common.tsx";
import { CaretLeft, CaretRight, Clock, FileText, Icon, Lock, Plus } from "../../../packages/ui/icon.tsx";
import type { Member } from "./settings.tsx";
import { ImportButton } from "./import-data.tsx";
import { EmptyState, SegmentedTabs, StatusPill } from "../../../packages/ui/primitives.tsx";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import { Select } from "../../../packages/ui/select.tsx";
import { PerspectiveHeader, type PerspectiveProps } from "./perspective-header.tsx";
import { allPerspective } from "./perspective.ts";
import {
  allInvoices,
  type availableWork,
  clockifyBills,
  invoiceActivity,
  invoiceOverview,
  invoiceState,
  type InvoiceFilters
} from "./invoice-overview.ts";

const tones = {
  Draft: "neutral",
  Void: "neutral",
  Unknown: "neutral",
  Paid: "success",
  Partial: "warning",
  Late: "danger",
  Open: "info"
} as const;
export function invoiceStatus(invoice: Invoice, today: string) {
  const label = invoiceState(invoice, today);
  return <StatusPill label={label} tone={tones[label]} />;
}

const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
type ChartProps = Pick<ReturnType<typeof invoiceOverview>, "invoices" | "currencies"> & {
  currentYear: string;
  unbilled: ReturnType<typeof availableWork>["unbilled"];
};

const InvoiceChart = component$(({ invoices, currencies, currentYear, unbilled }: ChartProps) => {
  const unit = useSignal("");
  const chosenYear = useSignal("");
  const month = useSignal(-1);
  const currency = currencies.includes(unit.value) ? unit.value : currencies[0];
  const {
    open,
    paid,
    unbilled: estimate,
    historical,
    months,
    year,
    years
  } = invoiceActivity(invoices, currency, currentYear, { year: chosenYear.value, unbilled });
  const peak = Math.max(...months.map((m) => m.open + m.paid + m.unbilled));
  const step = 10 ** Math.floor(Math.log10(Math.max(1, peak)));
  const ceiling = Math.max(100, Math.ceil(peak / step) * step);
  const detail = months[month.value];
  function total(label: string, value: number, prior = 0) {
    const amount = money(value, currency);
    return (
      <div>
        <span>
          {label}
          {years.length > 1 && " · all years"}
        </span>
        <strong style={{ "--characters": amount.length }}>{amount}</strong>
        {prior > 0 && (
          <small>{prior === value ? "Historical only" : `Includes ${money(prior, currency)} historical`}</small>
        )}
      </div>
    );
  }
  return (
    <section class="invoice-overview" aria-label={`Invoice activity in ${currency}`}>
      <div class="invoice-totals">
        {total("Unbilled estimate", estimate)}
        {total("Total open", open, historical.open)}
        {total("Total paid", paid, historical.paid)}
      </div>
      <div class="invoice-chart">
        <div class="row">
          <h2>
            Billing activity ·{" "}
            {years.length === 1 ? (
              year
            ) : (
              <Select
                label="Activity year"
                value={year}
                options={years.map((id) => ({ id, label: id }))}
                change$={(value) => {
                  chosenYear.value = value;
                  month.value = -1;
                }}
              />
            )}
          </h2>
          <SegmentedTabs
            label="Chart currency"
            items={currencies.map((value) => ({ value, label: value }))}
            value={currency}
            onChange$={(value) => {
              unit.value = value;
              chosenYear.value = "";
              month.value = -1;
            }}
          />
        </div>
        <div class="invoice-axis">
          {peak > 0 && (
            <div class="invoice-scale">
              <span>{money(ceiling, currency, true)}</span>
              <span>0</span>
            </div>
          )}
          <div class="invoice-months">
            {months.map((m, index) => {
              const label = monthNames[index];
              if (!m.open && !m.paid && !m.unbilled) return <span key={label}>{label}</span>;
              const prior = historical.months[index];
              const title = [
                `${label} ${year}`,
                `${money(m.unbilled, currency)} unbilled`,
                `${money(m.open, currency)} open`,
                `${money(m.paid, currency)} paid`,
                prior.open || prior.paid
                  ? `Historical share: ${money(prior.open, currency)} open, ${money(prior.paid, currency)} paid`
                  : ""
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <Tooltip
                  key={label}
                  tip={title}
                  aria-pressed={month.value === index}
                  onClick$={() => (month.value = month.value === index ? -1 : index)}
                >
                  <span class="invoice-bar">
                    {m.unbilled > 0 && (
                      <span class="invoice-unbilled" style={{ height: `${(100 * m.unbilled) / ceiling}%` }} />
                    )}
                    {m.open > 0 && <span class="invoice-open" style={{ height: `${(100 * m.open) / ceiling}%` }} />}
                    {m.paid > 0 && <span class="invoice-paid" style={{ height: `${(100 * m.paid) / ceiling}%` }} />}
                  </span>
                  {label}
                </Tooltip>
              );
            })}
            {!peak && <small>No billing activity in {year}</small>}
          </div>
        </div>
        <div class="invoice-legend" aria-live="polite">
          {(historical.open > 0 || historical.paid > 0) && (
            <span class="invoice-private">
              <Icon icon={Lock} size={13} />
              {open > historical.open && historical.open > 0
                ? `${money(open - historical.open, currency)} due · Historical balances are private`
                : "Historical amounts are private, not due."}
            </span>
          )}
          {detail && <strong>{monthNames[month.value]}</strong>}
          <span>
            <i class="invoice-unbilled" />
            {detail && `${money(detail.unbilled, currency)} `}Unbilled
          </span>
          <span>
            <i class="invoice-open" />
            {detail && `${money(detail.open, currency)} `}Open
          </span>
          <span>
            <i class="invoice-paid" />
            {detail && `${money(detail.paid, currency)} `}Paid
          </span>
        </div>
        <small class="invoice-activity-note">Unbilled by session start · Open and paid by issue date</small>
      </div>
    </section>
  );
});

const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeZone: "UTC" });
function friendlyDate(date: string, today: string) {
  if (date === today) return "today";
  const short = shortDate.format(new Date(date));
  return date.slice(0, 4) === today.slice(0, 4) ? short : `${short}, ${date.slice(0, 4)}`;
}

const pageSize = 6;
type DashboardProps = PerspectiveProps & {
  w: Member;
  invoicePdf$: (sourceId: string) => Promise<string>;
  today: string;
  filters: Signal<InvoiceFilters>;
  available: ReturnType<typeof availableWork>;
  openImport$: () => void;
  create$: () => void;
  open$: (invoice: Invoice, action?: "fix" | "payment") => void;
};

const InvoiceDownload = component$(
  ({ sourceId, number, invoicePdf$ }: Pick<DashboardProps, "invoicePdf$"> & { sourceId: string; number: string }) => {
    const loading = useSignal(false);
    const failed = useSignal(false);
    return (
      <div>
        <button
          class="invoice-next"
          disabled={loading.value}
          onClick$={async () => {
            if (loading.value) return;
            loading.value = true;
            failed.value = false;
            try {
              const raw = atob(await invoicePdf$(sourceId));
              const bytes = Uint8Array.from(raw, (char) => char.charCodeAt(0));
              const link = document.createElement("a");
              link.download = `invoice-${number.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 100)}.pdf`;
              link.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
              try {
                link.click();
              } finally {
                URL.revokeObjectURL(link.href);
              }
            } catch {
              failed.value = true;
            } finally {
              loading.value = false;
            }
          }}
        >
          <Icon icon={FileText} size={16} />
          {loading.value ? "Downloading…" : "Download PDF"}
        </button>
        {failed.value && <small role="alert">Couldn’t download this PDF. Please try again.</small>}
      </div>
    );
  }
);

export const InvoiceDashboard = component$((props: DashboardProps) => {
  const { w, today, filters, available, openImport$, create$, open$, changePerspective$ } = props;
  const exactDate = useSignal("");
  const expanded = useSignal("");
  const { search, filter, page } = filters.value;
  const { client, project } = props.perspective.value;
  const { currencies, invoices, matches, attention, open, unlinked } = invoiceOverview(w, today, {
    ...filters.value,
    client,
    project
  });
  const items: { value: InvoiceFilters["filter"]; label: string }[] = [
    { value: "all", label: "All invoices" },
    { value: "attention", label: `Needs attention · ${attention}` },
    { value: "open", label: `Open · ${open}` },
    { value: "paid", label: "Paid" }
  ];
  const first = Math.min(page, Math.max(0, Math.ceil(matches.length / pageSize) - 1)) * pageSize;
  const visible = matches.slice(first, first + pageSize);
  return (
    <section class="invoice-dashboard">
      <PerspectiveHeader
        key="perspective-header"
        {...props}
        title="Invoices"
        description="Review invoices, balances and available work."
      >
        <button class="primary" disabled={!available.count} onClick$={create$}>
          <Icon icon={Plus} />
          New invoice
        </button>
      </PerspectiveHeader>
      {project && (
        <p class="invoice-perspective-note">
          Showing whole invoices that include this project; they may also include other projects.
          {unlinked > 0 &&
            ` ${unlinked} ${unlinked === 1 ? "invoice has" : "invoices have"} no reliable project link and are not shown.`}
        </p>
      )}
      <InvoiceChart
        key={`${client}:${project}`}
        invoices={invoices}
        unbilled={available.unbilled}
        currencies={currencies}
        currentYear={today.slice(0, 4)}
      />
      <div class="invoice-filters row">
        <SegmentedTabs
          label="Invoice filter"
          items={items}
          value={filter}
          variant="underline"
          onChange$={(value) => (filters.value = { ...filters.value, filter: value, page: 0 })}
        />
        <input
          aria-label="Search invoices"
          type="search"
          placeholder="Find ID or client"
          value={search}
          onInput$={(_, el) => (filters.value = { ...filters.value, search: el.value, page: 0 })}
        />
      </div>
      <table key="list" class="invoice-list" aria-label="Invoices">
        <thead>
          <tr>
            <th scope="col">Status</th>
            <th scope="col">Issue date</th>
            <th scope="col">Invoice ID</th>
            <th scope="col">Client</th>
            <th scope="col">Balance</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {visible.map(({ invoice: i, name, action, key, status, group }) => {
            const id = i.number ?? "Unnumbered";
            const draftTitle = "kind" in i ? "" : i.description;
            const date = status !== "Draft" && i.issued;
            const issuedLabel = date ? fullDate.format(new Date(date)) : undefined;
            const exact = exactDate.value === key;
            const archive = "kind" in i;
            const pdf = archive && i.sourceId && w.invoicePdfIds?.includes(i.sourceId) ? i.sourceId : undefined;
            const details = archive && expanded.value === key;
            const linked =
              details && w.clockify && clockifyBills(w.clockify).find((bill) => bill.invoice === i)?.seconds;
            function view() {
              if ("kind" in i) expanded.value = details ? "" : key;
              else open$(i);
            }
            return (
              <Fragment key={key}>
                <tr>
                  <td>
                    <StatusPill label={archive && status === "Unknown" ? i.status : status} tone={tones[status]} />
                    {!archive && status !== "Paid" && <small>Due {friendlyDate(i.due, today)}</small>}
                  </td>
                  <td>
                    {date ? (
                      <Tooltip
                        key={key}
                        class="invoice-date"
                        aria-label={`Issued ${issuedLabel}`}
                        aria-pressed={exact}
                        tip={issuedLabel}
                        onClick$={() => (exactDate.value = exact ? "" : key)}
                      >
                        <time dateTime={date}>
                          {exact ? issuedLabel : date === today ? "Today" : friendlyDate(date, today)}
                        </time>
                      </Tooltip>
                    ) : (
                      <small>Not issued</small>
                    )}
                  </td>
                  <td>
                    <button
                      class="invoice-id"
                      aria-label={`View ${archive ? `historical invoice ${id}` : (i.number ?? `draft ${draftTitle}`)} for ${name}`}
                      aria-expanded={archive ? details : undefined}
                      onClick$={view}
                    >
                      <span>{id}</span>
                      <Icon icon={CaretRight} size={14} />
                    </button>
                    {archive && <small>{pdf ? "Historical · PDF" : "Historical"}</small>}
                    {!archive && !i.number && <small>{draftTitle || "Untitled draft"}</small>}
                    {!archive && i.from && i.through && (
                      <small>
                        {friendlyDate(i.from, today)} – {friendlyDate(i.through, today)}
                      </small>
                    )}
                  </td>
                  <td>{name}</td>
                  <td>
                    <strong>{group ? money(i.balance, i.currency) : "—"}</strong>
                    <small>
                      {status === "Draft"
                        ? `${money(i.total, i.currency)} draft`
                        : group && i.balance < i.total
                          ? `${money(i.total, i.currency)} total`
                          : i.currency}
                    </small>
                  </td>
                  <td>
                    {archive ? (
                      <button class="invoice-next" aria-expanded={details} onClick$={view}>
                        {details ? "Hide details" : "View"}
                      </button>
                    ) : (
                      <button
                        class="invoice-next"
                        data-correction={!!action}
                        aria-label={
                          action ?? (!i.number ? "Review draft" : i.balance ? "Record payment" : "View invoice")
                        }
                        onClick$={() => open$(i, action ? "fix" : i.number && i.balance ? "payment" : undefined)}
                      >
                        {action ?? (!i.number ? "Review" : i.balance ? "Record payment" : "View")}
                      </button>
                    )}
                  </td>
                </tr>
                {details && (
                  <tr class="invoice-original">
                    <td colSpan={6}>
                      <div class="row">
                        <div>
                          <strong>Original status: {i.status}</strong> · {i.issued} · {money(i.total, i.currency)}{" "}
                          {i.currency} total
                          {` · ${money(i.balance, i.currency)} remaining`}
                          {linked ? ` · ${duration(linked)} linked` : ""}
                          <small>This private copy doesn’t affect the client’s balance.</small>
                        </div>
                        {pdf && <InvoiceDownload sourceId={pdf} number={id} invoicePdf$={props.invoicePdf$} />}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {!visible.length && (
        <div key="empty">
          {search.trim() || filter !== "all" || client || project ? (
            <EmptyState
              title={filter === "attention" && !attention ? "No invoices need attention" : "No matching invoices"}
            >
              <button
                onClick$={() => {
                  filters.value = allInvoices;
                  changePerspective$(allPerspective);
                }}
              >
                Clear filters
              </button>
            </EmptyState>
          ) : (
            <EmptyState
              title="No invoices yet"
              description={
                available.count
                  ? "Choose New invoice to review billable work by period. Drafts stay private until you issue them."
                  : "Track billable time to create your first invoice."
              }
            />
          )}
        </div>
      )}
      {matches.length > pageSize && (
        <div key="pages" class="invoice-pages">
          <span aria-live="polite">
            {first + 1}–{first + visible.length} of {matches.length}
          </span>
          <Tooltip
            tip="Previous invoices"
            disabled={!first}
            onClick$={() => (filters.value = { ...filters.value, page: first / pageSize - 1 })}
          >
            <Icon icon={CaretLeft} />
          </Tooltip>
          <Tooltip
            tip="Next invoices"
            disabled={first + pageSize >= matches.length}
            onClick$={() => (filters.value = { ...filters.value, page: first / pageSize + 1 })}
          >
            <Icon icon={CaretRight} />
          </Tooltip>
        </div>
      )}
      <div key="footer" class="invoice-footer row">
        <span>
          <Icon icon={Clock} size={14} />
          Available to bill · {duration(available.seconds)} · {available.count}{" "}
          {available.count === 1 ? "session" : "sessions"}
        </span>
        <ImportButton modal open$={openImport$} />
      </div>
    </section>
  );
});
