import { component$, useConstant, useId, useSignal } from "@qwik.dev/core";
import { instructionLimit, Invalid, type BillingClient } from "../../../packages/contracts/index.ts";
import { field, formHandler } from "../../../packages/ui/common.tsx";
import { DateInput } from "../../../packages/ui/date-input.tsx";
import { Icon, Plus } from "../../../packages/ui/icon.tsx";
import { SegmentedTabs } from "../../../packages/ui/primitives.tsx";
import { buildPaymentCopy, paymentDefaults, type InstructionLanguage } from "./payment-copy.ts";

type Props = {
  client: BillingClient;
  language: InstructionLanguage;
  text: string;
  today: string;
  change$: (text: string, language: InstructionLanguage) => void;
};

const languages = [
  { value: "en", label: "English" },
  { value: "pt", label: "Português" }
] as const;

export const PaymentInstructions = component$(({ client, language, text, today, change$ }: Props) => {
  const id = useId();
  const dialog = useSignal<HTMLDialogElement>();
  const textarea = useSignal<HTMLTextAreaElement>();
  const initialText = useConstant(() => text);
  const locale = useSignal(language);
  const error = useSignal("");
  const defaults = paymentDefaults(client);
  const initial = {
    invoices: false,
    payment: !text && defaults.payment,
    pix: !text && defaults.pix,
    key: false,
    time: false
  };
  const sections = useSignal(initial);
  const enabled = sections.value;
  function toggle(name: keyof typeof initial, label: string) {
    return (
      <label class="row" key={name}>
        <input
          type="checkbox"
          checked={enabled[name]}
          onChange$={(_, el) => {
            sections.value = { ...sections.value, [name]: el.checked };
            error.value = "";
          }}
        />
        {label}
      </label>
    );
  }
  function link(name: string, label: string) {
    return (
      <label key={name}>
        {label}
        <input type="url" name={name} required placeholder="https://" spellcheck={false} />
      </label>
    );
  }
  return (
    <div class="payment-copy">
      <div class="row">
        <label for={id}>Payment instructions</label>
        <button
          type="button"
          aria-haspopup="dialog"
          onClick$={(_, button) => {
            locale.value = language;
            sections.value = initial;
            error.value = "";
            button.focus({ preventScroll: true });
            dialog.value?.showModal();
            dialog.value?.scrollTo(0, 0);
          }}
        >
          <Icon icon={Plus} size={14} /> Add instructions
        </button>
      </div>
      <textarea
        ref={textarea}
        id={id}
        rows={Math.min(14, Math.max(4, text.split("\n").length + 1))}
        required
        maxLength={instructionLimit}
        value={initialText}
        onInput$={(_, el) => change$(el.value, language)}
        placeholder="Write your own instructions or add payment and reference links."
      />
      <small>Check links and amounts before issuing. Passo Hours doesn’t create or verify provider links.</small>
      <dialog
        class="workspace-dialog instruction-dialog"
        ref={dialog}
        aria-labelledby={`${id}-title`}
        onClose$={(_, el) => {
          el.querySelector("form")?.reset();
          sections.value = { invoices: false, payment: false, pix: false, key: false, time: false };
        }}
      >
        <form
          autocomplete="off"
          preventdefault:submit
          onSubmit$={formHandler((data) => {
            const input = textarea.value!;
            const existing = input.value.trimEnd();
            if (!existing && !enabled.payment && !enabled.pix && !enabled.key) {
              error.value = "Choose a payment method or write instructions before adding a reference link.";
              return;
            }
            const fields = Object.fromEntries(Array.from(data.keys(), (name) => [name, field(data, name).trim()]));
            try {
              const copy = buildPaymentCopy(locale.value, client.currency, fields);
              const result = [existing, copy].filter(Boolean).join("\n\n");
              if (result.length > instructionLimit) {
                error.value = `Shorten the instructions to ${instructionLimit} characters.`;
                return;
              }
              // Only the helper writes the field; ordinary typing stays browser-owned.
              input.value = result;
              change$(result, locale.value);
              dialog.value?.close();
              input.focus();
            } catch (e) {
              error.value = e instanceof Invalid ? e.message : "Check the details and try again.";
            }
          })}
        >
          <h2 id={`${id}-title`}>Add instructions</h2>
          <small>Choose what to include for {client.name}. You can edit the wording before issuing.</small>
          <SegmentedTabs
            label="Instruction language"
            items={languages}
            value={locale.value}
            onChange$={(value) => (locale.value = value)}
          />
          {/* Keep inputs mounted across toggles; disabled groups are never submitted. */}
          <div class="instruction-section">
            {toggle("payment", "Payment link")}
            <fieldset hidden={!enabled.payment} disabled={!enabled.payment}>
              {link("payment", "Payment URL")}
              <label>
                Accepted methods (optional)
                <input
                  name="accepted"
                  maxLength={200}
                  placeholder={locale.value === "pt" ? "Cartão, ACH ou transferência" : "Credit card, ACH or wire"}
                />
              </label>
            </fieldset>
          </div>
          <div class="instruction-section">
            {toggle("pix", "Pix link")}
            <fieldset hidden={!enabled.pix} disabled={!enabled.pix}>
              {link("pix", "Pix URL")}
              {client.currency === "USD" && (
                <div class="stack" key="conversion">
                  <small>Optional conversion note. This does not change the amount due in USD.</small>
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
                </div>
              )}
            </fieldset>
          </div>
          <div class="instruction-section">
            {toggle("key", "Direct Pix transfer")}
            <fieldset hidden={!enabled.key} disabled={!enabled.key}>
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
              <div class="row">
                <label>
                  Recipient
                  <input name="recipient" maxLength={200} required />
                </label>
                <label>
                  Institution
                  <input name="institution" maxLength={200} required />
                </label>
              </div>
            </fieldset>
          </div>
          <div class="instruction-section">
            {toggle("invoices", "Outstanding invoices link")}
            <fieldset hidden={!enabled.invoices} disabled={!enabled.invoices}>
              {link("invoices", "Invoice summary URL")}
            </fieldset>
          </div>
          <div class="instruction-section">
            {toggle("time", "Time report link")}
            <fieldset hidden={!enabled.time} disabled={!enabled.time}>
              {link("time", "Time report URL")}
            </fieldset>
          </div>
          <small>Use links intended for this client. Do not paste a private portal bookmark.</small>
          {error.value && <p role="alert">{error.value}</p>}
          <div class="row dialog-actions">
            <button type="button" onClick$={() => dialog.value?.close()}>
              Cancel
            </button>
            <button class="primary" disabled={!Object.values(sections.value).some(Boolean)}>
              {text.trim() ? "Append to instructions" : "Insert instructions"}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
});
