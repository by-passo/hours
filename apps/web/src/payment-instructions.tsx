import { component$, Fragment, useConstant, useId, useSignal, useTask$, useVisibleTask$ } from "@qwik.dev/core";
import { instructionLimit, Invalid, type BillingClient } from "../../../packages/contracts/index.ts";
import {
  hasPortalCredential,
  invoiceLink,
  paymentLink,
  type PaymentLink
} from "../../../packages/contracts/invoice.ts";
import { field, formHandler } from "../../../packages/ui/common.tsx";
import { DateInput } from "../../../packages/ui/date-input.tsx";
import { DotsSixVertical, Icon, Pencil, Plus, Trash } from "../../../packages/ui/icon.tsx";
import { PaymentButton, paymentLabel } from "../../../packages/ui/payment-button.tsx";
import { SegmentedTabs } from "../../../packages/ui/primitives.tsx";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import { buildPaymentCopy, paymentDefaults, type InstructionLanguage } from "./payment-copy.ts";
import { fallbackColor, sampleIcon } from "./payment-brand.ts";

type Kind = PaymentLink["kind"] | "key";
type Props = {
  client: BillingClient;
  language: InstructionLanguage;
  text: string;
  today: string;
  links: PaymentLink[];
  icon$: (host: string) => Promise<string | undefined>;
  change$: (text: string, language: InstructionLanguage) => void;
  update$: (links: PaymentLink[], removed?: number) => void;
};

const languages = [
  { value: "en", label: "English" },
  { value: "pt", label: "Português" }
] as const;
const titles = {
  payment: "Payment link",
  pix: "Pix link",
  key: "Direct Pix transfer",
  invoices: "Outstanding invoices link",
  time: "Time report link"
};
const urlLabels = { payment: "Payment URL", pix: "Pix URL", invoices: "Invoice summary URL", time: "Time report URL" };
const defaults = { payment: "", pix: "Pix", invoices: "Invoices", time: "Time report" };
const kinds = Object.keys(titles) as Kind[];

type DialogProps = Pick<Props, "client" | "language" | "today" | "icon$"> & {
  kind: Kind;
  existing?: PaymentLink;
  save$: (result: PaymentLink | string) => void;
  cancel$: () => void;
};

function providerName(host: string) {
  if (!host) return "";
  if (/(^|\.)higlobe\.com$/.test(host)) return "HiGlobe";
  const parts = host.split(".");
  const name = parts.at(-2) ?? parts[0];
  return name.slice(0, 1).toUpperCase() + name.slice(1);
}

const InstructionDialog = component$(
  ({ client, language, today, icon$, kind, existing, save$, cancel$ }: DialogProps) => {
    const dialog = useSignal<HTMLDialogElement>();
    const error = useSignal("");
    const url = useSignal(existing?.url ?? "");
    const name = useSignal(existing?.provider ?? (kind === "key" ? "" : defaults[kind]));
    const suggested = useSignal(existing?.template ?? "");
    const branded = useSignal(!existing || !!existing.icon);
    const brand = useSignal<{ icon: string; color: string; host: string }>();
    const loading = useSignal(false);
    const status = useSignal("");
    const host = invoiceLink(url.value) ? new URL(url.value).hostname : "";
    const provider = name.value.trim() || providerName(host);
    const title =
      (existing ? "Edit " : "Add ") +
      (kind === "pix" ? "Pix link" : titles[kind].replace(/^./, (first) => first.toLowerCase()));
    const pt = language === "pt";
    useVisibleTask$(
      () => {
        dialog.value?.showModal();
      },
      { strategy: "document-ready" }
    );
    useTask$(({ track, cleanup }) => {
      const value = track(url);
      const enabled = track(branded);
      brand.value = undefined;
      loading.value = false;
      status.value = "";
      if (!enabled || !invoiceLink(value)) return;
      const domain = new URL(value).hostname;
      if (existing?.icon && new URL(existing.url).hostname === domain) {
        brand.value = { host: domain, color: existing.color, icon: existing.icon };
        return;
      }
      // Ignore stale responses after a URL edit, opt-out or dismissal.
      let active = true;
      loading.value = true;
      const timer = window.setTimeout(async () => {
        try {
          const source = await icon$(domain);
          const palette = active && source ? await sampleIcon(source) : undefined;
          if (active && palette) brand.value = { ...palette, host: domain };
        } catch {
          // A provider may have no usable icon. Always allow a manual link.
        } finally {
          if (active) {
            loading.value = false;
            if (!brand.value) status.value = "No icon found. Using an initial and a fallback color.";
          }
        }
      }, 400);
      cleanup(() => {
        active = false;
        window.clearTimeout(timer);
      });
    });
    const palette = branded.value && brand.value?.host === host ? brand.value : undefined;
    const base =
      kind === "key"
        ? undefined
        : {
            kind,
            provider,
            url: url.value,
            icon: palette?.icon,
            color: palette?.color ?? fallbackColor(kind, host)
          };
    function commit(result: PaymentLink | string) {
      // Let the native dialog restore keyboard focus before it is unmounted.
      dialog.value?.close("saved");
      save$(result);
    }
    function submit(data: FormData) {
      const fields = Object.fromEntries(Array.from(data.keys(), (key) => [key, field(data, key).trim()]));
      try {
        if (!base || kind === "key") {
          const copy = buildPaymentCopy(language, client.currency, fields);
          if (hasPortalCredential(copy)) throw new Invalid("Remove the private portal link.");
          commit(copy);
          return;
        }
        if (!invoiceLink(base.url))
          throw new Invalid("Use an HTTPS link without login details or a private portal token.");
        const copy =
          suggested.value.trim() ||
          buildPaymentCopy(language, client.currency, { ...fields, provider, [kind]: base.url }).replace(
            base.url,
            "{link}"
          );
        if ([provider, copy].some(hasPortalCredential)) throw new Invalid("Remove the private portal link.");
        const result = paymentLink.safeParse({ ...base, template: copy });
        if (!result.success)
          throw new Invalid("Check the provider and use {link} exactly once in your description, without other URLs.");
        commit(result.data);
      } catch (e) {
        error.value = e instanceof Invalid ? e.message : "Check your details.";
      }
    }
    return (
      <dialog
        ref={dialog}
        aria-label={title}
        class="workspace-dialog instruction-dialog"
        onClose$={(_, el) => {
          if (el.returnValue !== "saved") cancel$();
        }}
      >
        <form autocomplete="off" preventdefault:submit onSubmit$={formHandler(submit)}>
          <h2>{title}</h2>
          {kind === "key" ? (
            <Fragment key="transfer">
              <div class="row">
                <label>
                  Key type (optional)
                  <input name="keyType" maxLength={60} />
                </label>
                <label>
                  Pix key
                  <input name="key" maxLength={200} required pattern=".*\S.*" />
                </label>
              </div>
              <label>
                Recipient
                <input name="recipient" maxLength={200} required />
              </label>
              <label>
                Institution
                <input name="institution" maxLength={200} required />
              </label>
            </Fragment>
          ) : (
            <Fragment key="destination">
              <label>
                {urlLabels[kind]}
                <input
                  type="url"
                  spellcheck={false}
                  required
                  maxLength={2048}
                  placeholder="https://"
                  value={url.value}
                  onInput$={(_, el) => {
                    url.value = el.value.trim();
                    error.value = "";
                  }}
                />
              </label>
              <small>Use an HTTPS link for this client. Never paste a private portal bookmark.</small>
              {(kind === "payment" || kind === "pix") && (
                <label>
                  Provider name
                  <input
                    maxLength={60}
                    value={name.value}
                    placeholder={providerName(host) || "e.g. HiGlobe"}
                    onInput$={(_, el) => (name.value = el.value)}
                  />
                </label>
              )}
              {!existing && kind === "payment" && (
                <label>
                  Accepted methods (optional)
                  <input
                    name="accepted"
                    maxLength={200}
                    placeholder={pt ? "Cartão, ACH ou transferência" : "Credit card, ACH or wire"}
                  />
                </label>
              )}
              {!existing && kind === "pix" && client.currency === "USD" && (
                <Fragment key="conversion">
                  <small>Optional conversion note. The amount due stays in USD.</small>
                  <div class="row">
                    <label>
                      BRL per USD
                      <input name="rate" inputMode="decimal" placeholder="0.00" />
                    </label>
                    <DateInput key="rate-date" label="Rate date" name="date" today={today} max={today} />
                  </div>
                  <label>
                    Rate source (optional)
                    <input name="source" maxLength={100} />
                  </label>
                </Fragment>
              )}
              {existing && (
                <label>
                  PDF description
                  <textarea
                    rows={4}
                    maxLength={1000}
                    value={suggested.value}
                    onInput$={(_, el) => (suggested.value = el.value)}
                  />
                  <small>Move {"{link}"} anywhere in the text. It prints the full address.</small>
                </label>
              )}
              <div class="brand-option">
                <label class="row">
                  <input type="checkbox" checked={branded.value} onChange$={(_, el) => (branded.value = el.checked)} />
                  Use website icon and colors
                </label>
                <small>Only the website hostname goes to DuckDuckGo for icon lookup.</small>
                {base && !!provider && !!host && (
                  <PaymentButton key="preview" link={{ ...base, template: "" }} preview pt={pt} />
                )}
                <small key="lookup" role="status">
                  {loading.value ? "Finding icon…" : status.value}
                </small>
              </div>
            </Fragment>
          )}
          {error.value && <p role="alert">{error.value}</p>}
          <div class="row dialog-actions">
            <button type="button" onClick$={() => dialog.value?.close()}>
              Cancel
            </button>
            <button class="primary" disabled={loading.value}>
              {kind === "key" ? "Insert instructions" : existing ? "Save link" : "Add link"}
            </button>
          </div>
        </form>
      </dialog>
    );
  }
);

export const PaymentInstructions = component$(
  ({ client, language, text, today, change$, update$, links, icon$ }: Props) => {
    const id = useId();
    const textarea = useSignal<HTMLTextAreaElement>();
    const initialText = useConstant(() => text);
    const editing = useSignal<{ kind: Kind; index?: number }>();
    const error = useSignal("");
    const defaults = paymentDefaults(client);
    const selected = editing.value;
    const preferred = (kind: Kind) => (kind === "pix" && defaults.pix) || (kind === "payment" && defaults.payment);
    return (
      <div class="payment-copy">
        <div class="row">
          <label for={id} draggable data-document-block="instructions">
            <Icon icon={DotsSixVertical} size={14} />
            Payment instructions
          </label>
          <SegmentedTabs
            label="Instruction language"
            items={languages}
            value={language}
            onChange$={(value) => change$(text, value)}
          />
        </div>
        <textarea
          ref={textarea}
          id={id}
          rows={Math.min(14, Math.max(3, text.split("\n").length + 1))}
          maxLength={instructionLimit}
          value={initialText}
          onInput$={(_, el) => change$(el.value, language)}
          placeholder="Write instructions or add a payment method below."
        />
        <div class="add-instructions" role="group" aria-label="Add instructions">
          {[...kinds]
            .sort((a, b) => Number(preferred(b)) - Number(preferred(a)))
            .map((kind) => (
              <button
                key={kind}
                type="button"
                disabled={kind !== "key" && links.length >= 12}
                aria-haspopup="dialog"
                onClick$={() => (editing.value = { kind })}
              >
                <Icon icon={Plus} size={14} />
                {titles[kind]}
              </button>
            ))}
        </div>
        {error.value && <p role="alert">{error.value}</p>}
        {!!links.length && (
          <section class="payment-previews" aria-label="Client portal buttons">
            <strong>Client portal preview</strong>
            {links.map((link, index) => {
              const label = paymentLabel(link, language === "pt");
              return (
                <div class="payment-preview" key={index} draggable data-payment-block={index}>
                  <Icon icon={DotsSixVertical} />
                  <PaymentButton link={link} preview pt={language === "pt"} />
                  <Tooltip tip={`Edit ${label}`} onClick$={() => (editing.value = { kind: link.kind, index })}>
                    <Icon icon={Pencil} />
                  </Tooltip>
                  <Tooltip
                    tip={`Remove ${label}`}
                    onClick$={() =>
                      update$(
                        links.filter((_, n) => n !== index),
                        index
                      )
                    }
                  >
                    <Icon icon={Trash} />
                  </Tooltip>
                </div>
              );
            })}
            <small>Drag a button to its place in the preview. Edit a link to customize its PDF text.</small>
          </section>
        )}
        <small>Review each destination and amount before issuing. Passo Hours doesn’t verify provider links.</small>
        {selected && (
          <InstructionDialog
            client={client}
            language={language}
            today={today}
            icon$={icon$}
            kind={selected.kind}
            existing={selected.index === undefined ? undefined : links[selected.index]}
            cancel$={() => (editing.value = undefined)}
            save$={(result) => {
              error.value = "";
              if (typeof result === "string") {
                const input = textarea.value!;
                const value = [input.value.trimEnd(), result].filter(Boolean).join("\n\n");
                if (value.length > instructionLimit)
                  error.value = `Shorten the instructions to ${instructionLimit} characters.`;
                else {
                  input.value = value;
                  change$(value, language);
                }
              } else {
                const next = [...links];
                next[selected.index ?? links.length] = result;
                update$(next);
              }
              editing.value = undefined;
            }}
          />
        )}
      </div>
    );
  }
);
