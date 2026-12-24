import { component$, useSignal, useVisibleTask$ } from "@qwik.dev/core";
import { formatBillingAddress, type BillingAddress } from "../../../packages/contracts/address.ts";
import { currency, type Client, type Currency, type Workspace } from "../../../packages/contracts/index.ts";
import { commonSchedule, periodOf } from "../../../packages/billing/calendar.ts";
import { estimateWork } from "../../../packages/billing/index.ts";
import { field, formHandler, money, now, type Send } from "../../../packages/ui/common.tsx";
import { ArrowUpRight, CaretRight, Icon, Pencil, Plus } from "../../../packages/ui/icon.tsx";
import { EmptyState, ProjectChip, SectionHeading } from "../../../packages/ui/primitives.tsx";
import { CurrencyPicker } from "../../../packages/ui/rate-field.tsx";
import { Select } from "../../../packages/ui/select.tsx";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import { workByClient } from "./invoice-overview.ts";
import { periodUnit } from "./period-labels.ts";
import { BillingAddressFields } from "./billing-address.tsx";
import "./clients.css";

type Props = {
  w: Workspace;
  send: Send;
  project$: (id: string) => void;
  newProject$: (clientId: string) => void;
  invoices$: (clientId: string) => void;
  preview$: (clientId: string) => void;
  initialNew?: boolean;
  cancelNew$?: () => void;
};

export function clientBalances(w: Workspace, at: number) {
  const totals = new Map<string, { currency: Currency; unbilled: number; outstanding: number; label: string }>();
  const work = workByClient(w);
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: w.issuer.zone });
  const today = date.format(at * 1000);
  for (const { id, currency } of w.clients) {
    if (!currency) continue;
    const schedule = commonSchedule(w.projects.filter((p) => p.client === id && p.rates.length));
    const from = schedule && periodOf(today, schedule).from;
    const sessions = work.get(id) ?? [];
    const { amount: unbilled } = estimateWork(
      from ? sessions.filter(({ entry }) => date.format(entry.start * 1000) >= from) : sessions
    );
    const label = schedule ? `Unbilled this ${periodUnit(schedule.cycle)}` : "Unbilled · all time";
    totals.set(id, { currency, unbilled, outstanding: 0, label });
  }
  for (const invoice of w.invoices) {
    const total = totals.get(invoice.client);
    if (invoice.number && invoice.issued && total?.currency === invoice.currency) total.outstanding += invoice.balance;
  }
  return totals;
}

function initials(name: string) {
  const words = name.trim().split(/\s+/, 2);
  return (words.length === 1 ? Array.from(name).slice(0, 2) : words.map((word) => Array.from(word)[0]))
    .join("")
    .toUpperCase();
}

type Edit = { client?: Client; address?: boolean };
type EditorProps = { client?: Client; defaultCurrency: Currency; send: Send; close$: () => void };
const languages = ["English", "Português", "Español", "Français", "Deutsch"];
const languageOptions = [
  { id: "", label: "Not set" },
  ...languages.map((id) => ({ id, label: id })),
  { id: "other", label: "Other…" }
];
const methods = ["Pix", "Higlobe", "US bank transfer", "Manual instructions"];
const dueOptions = [
  { id: "default", label: "10 days (default)" },
  { id: "0", label: "Same day" },
  { id: "7", label: "7 days" },
  { id: "10", label: "10 days" },
  { id: "14", label: "14 days" },
  { id: "30", label: "30 days" },
  { id: "60", label: "60 days" },
  { id: "custom", label: "Custom…" }
];

const ClientEditor = component$(({ client, defaultCurrency, send, close$ }: EditorProps) => {
  const initial = client ? (client.language ?? "") : "English";
  const custom = initial && !languages.includes(initial) ? initial : "";
  const language = useSignal(custom ? "other" : initial);
  const code = useSignal(client ? client.currency : defaultCurrency);
  const preferred = client ? (client.methods ?? []) : ["Manual instructions"];
  const saving = useSignal(false);
  const retry = useSignal<{ input: string; operation: string }>();
  const terms = client ? client.terms : 10;
  const due = useSignal(
    terms === undefined
      ? "default"
      : dueOptions.some((option) => option.id === String(terms))
        ? String(terms)
        : "custom"
  );
  const customDays = useSignal(terms !== undefined && due.value === "custom" ? String(terms) : "");
  return (
    <form
      class="card client-editor"
      preventdefault:submit
      onSubmit$={formHandler(async (data, form) => {
        if (saving.value) return;
        const optional = (key: string) => field(data, key).trim() || undefined;
        const selected = data.getAll("methods").map(String);
        const country = optional("country");
        const structured = field(data, "addressMode") === "structured";
        const billingAddress: BillingAddress | undefined = structured
          ? {
              street: field(data, "street"),
              unit: field(data, "unit"),
              district: field(data, "district"),
              city: field(data, "city"),
              region: field(data, "region"),
              postalCode: field(data, "postalCode")
            }
          : undefined;
        const address = billingAddress ? formatBillingAddress(billingAddress, country) : field(data, "address").trim();
        if (structured && client?.address && !address && !confirm("Clear the existing billing address?")) return;
        const input = {
          ...(client && { id: client.id, revision: client.revision ?? 0 }),
          name: field(data, "name").trim(),
          address,
          billingAddress,
          currency: code.value,
          contact: optional("contact"),
          email: optional("email"),
          country,
          language: language.value === "other" ? optional("language") : language.value || undefined,
          terms: due.value === "default" ? undefined : Number(due.value === "custom" ? customDays.value : due.value),
          methods: selected.length ? selected : undefined
        };
        const key = JSON.stringify(input);
        if (retry.value?.input !== key) retry.value = { input: key, operation: crypto.randomUUID() };
        saving.value = true;
        const saved = await send(client ? "update_client" : "create_client", input, retry.value.operation);
        saving.value = false;
        if (saved) close$();
        else form.closest("main")?.scrollIntoView();
      })}
    >
      <h2>{client ? "Edit billing details" : "New client"}</h2>
      <fieldset class="client-fields" disabled={saving.value}>
        <label>
          Company or client name
          <input
            name="name"
            required
            pattern=".*\S.*"
            maxLength={300}
            value={client?.name}
            autoComplete="organization"
          />
        </label>
        <label>
          Billing contact
          <input name="contact" maxLength={300} value={client?.contact} autoComplete="name" />
        </label>
        <label>
          Email
          <input type="email" name="email" maxLength={254} value={client?.email} autoComplete="email" />
        </label>
        <div class="client-language">
          <Select
            label="Invoice language"
            showLabel
            value={language.value}
            options={languageOptions}
            change$={(value) => (language.value = value)}
          />
          {language.value === "other" && (
            <label>
              Other language
              <input name="language" maxLength={80} value={custom} required pattern=".*\S.*" />
            </label>
          )}
        </div>
        {client ? (
          <label>
            Currency
            <input readOnly value={client.currency ?? "Not set"} />
          </label>
        ) : (
          <CurrencyPicker
            value={code.value ?? defaultCurrency}
            change$={(value) => (code.value = value ?? defaultCurrency)}
          />
        )}
        <div class="client-due">
          <Select
            label="When is payment due?"
            showLabel
            value={due.value}
            options={dueOptions}
            change$={(value) => (due.value = value)}
          />
          {due.value === "custom" && (
            <label>
              Days from draft creation
              <input
                type="number"
                min="0"
                max="365"
                required
                value={customDays.value}
                onInput$={(_, el) => (customDays.value = el.value)}
              />
            </label>
          )}
          <small>Counts from the day you start a draft. You can change the due date before issuing.</small>
        </div>
      </fieldset>
      <BillingAddressFields client={client} disabled={saving.value} />
      <fieldset class="client-methods" disabled={saving.value}>
        <legend>Preferred payment methods</legend>
        {Array.from(new Set([...methods, ...preferred]), (method) => {
          const usdOnly = method === "Higlobe" || method === "US bank transfer";
          return (
            <label class="row" key={method}>
              <input
                type="checkbox"
                name="methods"
                value={method}
                checked={preferred.includes(method)}
                disabled={usdOnly && code.value !== "USD"}
              />
              {method}
            </label>
          );
        })}
      </fieldset>
      <small>Set payment instructions on each invoice. Higlobe and US bank transfers are for USD invoices only.</small>
      <div class="client-buttons">
        <button class="primary" disabled={saving.value}>
          {client ? "Save changes" : "Create client"}
        </button>
        <button type="button" disabled={saving.value} onClick$={close$}>
          Cancel
        </button>
      </div>
    </form>
  );
});

export const Clients = component$(
  ({ w, send, project$, newProject$, invoices$, preview$, initialNew, cancelNew$ }: Props) => {
    // Keep the revision the owner actually opened, even if a poll replaces w.
    const editing = useSignal<Edit | undefined>(initialNew ? {} : undefined);
    const region = useSignal<HTMLDivElement>();
    const returnTo = useSignal<string>();
    useVisibleTask$(
      ({ track }) => {
        const editor = track(editing);
        const el = region.value;
        if (!el) return;
        if (editor) {
          returnTo.value = editor.client?.id ?? "";
          if (el.getBoundingClientRect().top < 0) el.scrollIntoView();
          el.querySelector<HTMLElement>(
            editor.address ? "[name=street]:not(:disabled), [name=address]:not(:disabled)" : "[name=name]"
          )?.focus();
        } else if (returnTo.value !== undefined) {
          const id = returnTo.value;
          el.querySelector<HTMLElement>(
            id ? `[data-client="${CSS.escape(id)}"] .client-edit` : ".ui-heading button"
          )?.focus();
        }
      },
      { strategy: "document-ready" }
    );
    if (editing.value) {
      return (
        <div class="clients stack" ref={region}>
          <SectionHeading title="Clients" level={1} />
          <ClientEditor
            client={editing.value.client}
            defaultCurrency={w.profile?.currency ?? currency.options[0]}
            send={send}
            close$={() => (initialNew && cancelNew$ ? cancelNew$() : (editing.value = undefined))}
          />
        </div>
      );
    }
    const totals = clientBalances(w, now());
    return (
      <div class="clients stack" ref={region}>
        <SectionHeading title="Clients" level={1} subtitle="Billing details, projects and private portals.">
          <button class="primary" onClick$={() => (editing.value = {})}>
            <Icon icon={Plus} size={14} /> New client
          </button>
        </SectionHeading>
        {!w.clients.length && (
          <EmptyState
            title="No clients yet"
            description="Create your first client or import projects from another platform."
          />
        )}
        <div class="client-grid">
          {w.clients.map((client) => {
            const { id, name, country, terms, methods } = client;
            const total = totals.get(id);
            const projects = w.projects.filter((p) => p.client === id);
            const preferences = [
              client.language,
              terms !== undefined &&
                (terms === 0 ? "Due the day a draft is started" : `Due ${terms} days after draft creation`),
              methods?.join(", ") || "Set methods per invoice"
            ];
            return (
              <section class="card client-card" key={id} data-client={id} aria-label={name}>
                <header class="client-identity">
                  <b aria-hidden="true">{initials(name)}</b>
                  <div>
                    <h2>{name}</h2>
                    <small>{[country, client.currency ?? "Non-billable"].filter(Boolean).join(" · ")}</small>
                  </div>
                  <Tooltip
                    class="client-edit"
                    tip="Edit billing details"
                    aria-label={`Edit ${name}`}
                    onClick$={() => (editing.value = { client })}
                  >
                    <Icon icon={Pencil} />
                  </Tooltip>
                </header>
                <dl class="client-balances">
                  <div>
                    <dt>Outstanding</dt>
                    <dd>{total ? money(total.outstanding, total.currency) : "—"}</dd>
                  </div>
                  <div>
                    <dt>{total?.label ?? "Unbilled"}</dt>
                    <dd>{total ? money(total.unbilled, total.currency) : "—"}</dd>
                  </div>
                </dl>
                <div class="client-contact">
                  {client.contact && <strong>{client.contact}</strong>}
                  {client.email && <span>{client.email}</span>}
                  {client.address ? (
                    <span class="client-address">{client.address}</span>
                  ) : (
                    <button onClick$={() => (editing.value = { client, address: true })}>Add billing address</button>
                  )}
                  <span>{preferences.filter(Boolean).join(" · ")}</span>
                </div>
                <div class="row client-projects">
                  <h3>Projects</h3>
                  <button onClick$={() => newProject$(id)}>
                    <Icon icon={Plus} size={13} /> Project
                  </button>
                </div>
                <div>
                  {!projects.length && <small>No projects yet</small>}
                  {projects.map((project) => (
                    <button class="client-project" key={project.id} onClick$={() => project$(project.id)}>
                      <ProjectChip project={project} />
                      <Icon icon={CaretRight} size={14} />
                    </button>
                  ))}
                </div>
                <footer class="client-buttons">
                  <button onClick$={() => invoices$(id)}>Invoices</button>
                  <button class="primary" onClick$={() => preview$(id)}>
                    Preview portal <Icon icon={ArrowUpRight} />
                  </button>
                </footer>
              </section>
            );
          })}
        </div>
      </div>
    );
  }
);
