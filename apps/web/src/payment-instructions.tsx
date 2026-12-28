import { component$, useConstant, useId, useSignal } from "@qwik.dev/core";
import { instructionLimit, type BillingClient } from "../../../packages/contracts/index.ts";
import type { PaymentLink } from "../../../packages/contracts/invoice.ts";
import { SegmentedTabs } from "../../../packages/ui/primitives.tsx";
import { paymentDefaults, type InstructionLanguage } from "./payment-copy.ts";
import { InstructionDialog, titles, type Kind } from "./instruction-dialog.tsx";
import { PaymentLinks } from "./payment-links.tsx";

type Props = {
  client: BillingClient;
  language: InstructionLanguage;
  text: string;
  today: string;
  links: PaymentLink[];
  icon$: (host: string) => Promise<string | undefined>;
  change$: (text: string, language: InstructionLanguage) => void;
  move$: (from: string, to: string) => void;
  update$: (links: PaymentLink[], removed?: number) => void;
};

const languages = [
  { value: "en", label: "English" },
  { value: "pt", label: "Português" }
] as const;
const hints = {
  payment: "Let the client pay through a provider.",
  pix: "Add a Pix checkout and an optional exchange rate.",
  key: "Insert a Pix key, recipient and bank as text.",
  invoices: "Link to a summary of unpaid invoices.",
  time: "Share a breakdown of the hours billed."
};
const kinds = Object.keys(titles) as Kind[];

export const PaymentInstructions = component$(
  ({ client, language, text, today, change$, update$, move$, links, icon$ }: Props) => {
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
          <h2 id={id}>Payment instructions</h2>
          <SegmentedTabs
            label="Instruction language"
            items={languages}
            value={language}
            onChange$={(value) => change$(text, value)}
          />
        </div>
        <textarea
          ref={textarea}
          aria-labelledby={id}
          rows={Math.min(14, Math.max(3, text.split("\n").length + 1))}
          maxLength={instructionLimit}
          value={initialText}
          onInput$={(_, el) => change$(el.value, language)}
          placeholder="Write instructions or add a payment method below."
        />
        <PaymentLinks
          links={links}
          language={language}
          currency={client.currency}
          icon$={icon$}
          update$={update$}
          move$={move$}
          edit$={(index) => (editing.value = { kind: links[index].kind, index })}
          options={kinds
            .filter((kind) => kind === "key" || links.length < 12)
            .sort((a, b) => Number(preferred(b)) - Number(preferred(a)))
            .map((kind) => ({ id: kind, label: titles[kind], hint: hints[kind] }))}
          add$={(kind) => (editing.value = { kind: kind as Kind })}
        />
        {error.value && <p role="alert">{error.value}</p>}
        <small>Review each destination and amount before issuing. Passo Hours doesn’t verify provider links.</small>
        {selected && (
          <InstructionDialog
            client={client}
            language={language}
            today={today}
            icon$={icon$}
            kind={selected.kind}
            existing={selected.index === undefined ? undefined : links[selected.index]}
            remove$={
              selected.index === undefined
                ? undefined
                : () => {
                    update$(
                      links.filter((_, index) => index !== selected.index),
                      selected.index
                    );
                    editing.value = undefined;
                  }
            }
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
