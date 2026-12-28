import { component$, Fragment, useSignal, useTask$, useVisibleTask$ } from "@qwik.dev/core";
import { Invalid, type BillingClient } from "../../../packages/contracts/index.ts";
import {
  hasPortalCredential,
  invoiceLink,
  paymentLink,
  type PaymentLink
} from "../../../packages/contracts/invoice.ts";
import { field, formHandler } from "../../../packages/ui/common.tsx";
import { DateInput } from "../../../packages/ui/date-input.tsx";
import { Icon, Trash } from "../../../packages/ui/icon.tsx";
import { PaymentButton } from "../../../packages/ui/payment-button.tsx";
import { buildPaymentCopy, type InstructionLanguage } from "./payment-copy.ts";
import { fallbackColor, paymentSite, findBrand } from "./payment-brand.ts";

export type Kind = PaymentLink["kind"] | "key";
export const titles = {
  payment: "Payment link",
  pix: "Pix link",
  key: "Direct Pix transfer",
  invoices: "Outstanding invoices link",
  time: "Time report link"
};
const urlLabels = { payment: "Payment URL", pix: "Pix URL", invoices: "Invoice summary URL", time: "Time report URL" };
const defaults = { payment: "", pix: "Pix", invoices: "Invoices", time: "Time report" };

type DialogProps = {
  client: BillingClient;
  language: InstructionLanguage;
  today: string;
  icon$: (host: string) => Promise<string | undefined>;
  remove$?: () => void;
  kind: Kind;
  existing?: PaymentLink;
  save$: (result: PaymentLink | string) => void;
  cancel$: () => void;
};

export const InstructionDialog = component$(
  ({ client, language, today, icon$, kind, existing, save$, remove$, cancel$ }: DialogProps) => {
    const dialog = useSignal<HTMLDialogElement>();
    const error = useSignal("");
    const url = useSignal(existing?.url ?? "");
    const name = useSignal(existing?.provider ?? (kind === "key" ? "" : defaults[kind]));
    const suggested = useSignal(existing?.template ?? "");
    const branded = useSignal(!existing || !!existing.icon);
    const brand = useSignal<{ icon: string; color: string; host: string }>();
    const loading = useSignal(false);
    const status = useSignal("");
    const site = paymentSite(url.value);
    const host = site?.domain ?? "";
    const provider = name.value.trim() || site?.provider || "";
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
      const domain = track(() => paymentSite(url.value)?.domain);
      const enabled = track(branded);
      brand.value = undefined;
      loading.value = false;
      status.value = "";
      if (!enabled || !domain) return;
      if (existing?.icon && paymentSite(existing.url)?.domain === domain) {
        brand.value = { host: domain, color: existing.color, icon: existing.icon };
        return;
      }
      // Ignore stale responses after a URL edit, opt-out or dismissal.
      let active = true;
      loading.value = true;
      const timer = window.setTimeout(async () => {
        const palette = await findBrand(domain, icon$);
        if (!active) return;
        loading.value = false;
        if (palette) brand.value = { ...palette, host: domain };
        else status.value = "No icon found. Using an initial and a fallback color.";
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
            hidden: existing?.hidden,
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
                    placeholder={site?.provider || "e.g. HiGlobe"}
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
                <small>Only the root domain goes to DuckDuckGo for icon lookup.</small>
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
            {remove$ && (
              <button
                type="button"
                class="remove-link"
                onClick$={() => {
                  dialog.value?.close("saved");
                  remove$();
                }}
              >
                <Icon icon={Trash} size={15} />
                Remove link
              </button>
            )}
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
