import {
  $,
  component$,
  noSerialize,
  sync$,
  useId,
  useSignal,
  useTask$,
  useVisibleTask$,
  type NoSerialize
} from "@qwik.dev/core";
import type { Currency } from "../../../packages/contracts/index.ts";
import { paymentLink, type PaymentLink } from "../../../packages/contracts/invoice.ts";
import { ClipboardText, Icon, Pencil } from "../../../packages/ui/icon.tsx";
import { paymentLabel, paymentStyle, ProviderIcon } from "../../../packages/ui/payment-button.tsx";
import { Select } from "../../../packages/ui/select.tsx";
import type { Choice } from "../../../packages/ui/search-picker.tsx";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import { fallbackColor, findBrand, paymentSite } from "./payment-brand.ts";
import { watchPaymentClipboard, type ClipboardState } from "./payment-clipboard.ts";
import { buildPaymentCopy, type InstructionLanguage } from "./payment-copy.ts";
import { paymentDrops } from "./invoice-layout.ts";
import "./payment-links.css";

type Props = {
  links: PaymentLink[];
  language: InstructionLanguage;
  currency: Currency;
  update$: (links: PaymentLink[]) => void;
  icon$: (domain: string) => Promise<string | undefined>;
  edit$: (index: number) => void;
  move$: (from: string, to: string) => void;
  options: Choice[];
  add$: (kind: string) => void;
};

const guidance = {
  off: "Check HTTPS links while this editor has focus. DuckDuckGo gets only the root domain for icons.",
  checking: "Checking clipboard access…",
  watching: "Copy an HTTPS link, then select it to include it on this invoice.",
  once: "This browser checks once per click. Select a suggestion to include it.",
  blocked: "Clipboard access is blocked. Allow it in browser settings or add a link manually.",
  unavailable: "Clipboard access is unavailable. Add a link manually."
};

export const PaymentLinks = component$((props: Props) => {
  const { links, language, currency, icon$, edit$, update$, move$, add$, options } = props;
  const hint = useId();
  const row = useSignal<HTMLDivElement>();
  const state = useSignal<ClipboardState>("off");
  const session = useSignal<NoSerialize<AbortController>>();
  const copied = useSignal("");
  const brand = useSignal<{ url: string; color: string; icon?: string }>();
  const active = state.value === "watching" || state.value === "checking";
  const full = links.length >= 12;
  const url = copied.value;
  const site = !full && !links.some((link) => link.url === url) && paymentSite(url);
  const pt = language === "pt";

  useVisibleTask$(
    ({ cleanup }) => {
      cleanup(paymentDrops(row.value!, move$));
      cleanup(() => session.value?.abort());
    },
    { strategy: "document-ready" }
  );

  useTask$(({ track, cleanup }) => {
    const url = track(copied);
    brand.value = undefined;
    if (!url || props.links.some((link) => link.url === url) || props.links.length >= 12) return;
    const site = paymentSite(url);
    if (!site) return;
    let stale = false;
    void findBrand(site.domain, icon$).then((palette) => {
      if (!stale) brand.value = { url, color: fallbackColor("payment", site.domain), ...palette };
    });
    cleanup(() => {
      stale = true;
    });
  });

  const ready = brand.value?.url === url ? brand.value : undefined;
  const suggested = site &&
    ready && {
      ...ready,
      kind: "payment" as const,
      provider: site.provider,
      template: buildPaymentCopy(language, currency, { provider: site.provider, payment: url }).replace(url, "{link}")
    };
  return (
    <div class="payment-controls">
      <div key="options" ref={row} class="payment-options" role="group" aria-label="Payment links">
        {site && (
          <div key="copied" class="payment-suggestion">
            {suggested ? (
              <button
                key="ready"
                type="button"
                aria-pressed="false"
                class="suggested-link"
                style={paymentStyle(suggested.color)}
                title={`Include copied link from ${site.domain}`}
                onClick$={() => {
                  const link = paymentLink.parse(suggested);
                  update$([link, ...links]);
                  copied.value = "";
                }}
              >
                <ProviderIcon link={suggested} />
                <span>{paymentLabel(suggested, pt)}</span>
              </button>
            ) : (
              <button key="loading" type="button" class="suggested-link" disabled aria-busy="true">
                <span class="provider-placeholder" aria-hidden="true" />
                Finding {site.provider}…
              </button>
            )}
          </div>
        )}
        {links.map((link, index) => {
          const label = paymentLabel(link, pt);
          return (
            <div
              key={index}
              draggable
              class="payment-chip"
              data-payment-chip={index}
              data-included={!link.hidden}
              style={paymentStyle(link.color)}
            >
              <button
                type="button"
                aria-pressed={!link.hidden}
                aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
                title={link.hidden ? "Include in invoice" : "Hide from invoice"}
                onClick$={() => {
                  const next = [...links];
                  next[index] = { ...link, hidden: link.hidden ? undefined : true };
                  update$(next);
                }}
                onKeyDown$={[
                  sync$((event: KeyboardEvent) => {
                    if (event.altKey && ["ArrowLeft", "ArrowRight"].includes(event.key)) event.preventDefault();
                  }),
                  $((event: KeyboardEvent, el: HTMLButtonElement) => {
                    if (!event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
                    const to = index + (event.key === "ArrowLeft" ? -1 : 1);
                    if (!links[to]) return;
                    move$(String(index), String(to));
                    el.closest(".payment-options")
                      ?.querySelectorAll<HTMLButtonElement>(".payment-chip [aria-pressed]")
                      [to]?.focus();
                  })
                ]}
              >
                <ProviderIcon link={link} />
                <span>{label}</span>
              </button>
              <Tooltip class="payment-link-edit" tip={`Edit ${label}`} onClick$={() => edit$(index)}>
                <Icon icon={Pencil} size={14} />
              </Tooltip>
            </div>
          );
        })}
        <Select label="Add instruction" display="Add instruction" value="" options={options} change$={add$} />
      </div>
      {links.length > 1 && <small>Drag to reorder or use Alt + ← / →.</small>}
      <div key="clipboard" class="clipboard-control">
        <button
          type="button"
          aria-pressed={active}
          aria-describedby={hint}
          disabled={state.value === "unavailable" || (full && !active)}
          onClick$={() => {
            session.value?.abort();
            copied.value = "";
            if (active) {
              state.value = "off";
              return;
            }
            const controller = new AbortController();
            session.value = noSerialize(controller);
            state.value = "checking";
            void watchPaymentClipboard(
              controller.signal,
              (url) => {
                // The listener can outlive several edits to the row.
                copied.value = props.links.length >= 12 || props.links.some((link) => link.url === url) ? "" : url;
              },
              (value) => {
                state.value = value;
                if (value !== "watching") controller.abort();
              }
            );
          }}
        >
          <Icon icon={ClipboardText} size={16} />
          {active ? "Stop suggestions" : state.value === "once" ? "Check clipboard" : "Suggest copied links"}
        </button>
        <small id={hint} role="status">
          {full
            ? "Remove a link to add another."
            : site
              ? `Copied from ${site.domain}. Select the button to include this link.`
              : guidance[state.value]}
        </small>
      </div>
    </div>
  );
});
