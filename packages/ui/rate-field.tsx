import { useId, component$, useSignal, type Signal } from "@qwik.dev/core";
import { currency, type Currency } from "../contracts/index.ts";
import { field } from "./common.tsx";
import { formatAmount, parseAmount } from "./money.ts";
import { SearchPicker } from "./search-picker.tsx";
import "./rate-field.css";

const names = new Intl.DisplayNames("en", { type: "currency" });
const choices = currency.options.map((code) => ({ id: code, label: code, detail: names.of(code) }));
const unset = { id: "", label: "Not set" };
type Selector = {
  value?: Currency;
  optional?: boolean;
  compact?: boolean;
  change$?: (currency?: Currency) => void;
};

export const CurrencyPicker = component$(({ value, optional, compact, change$ }: Selector) => {
  const local = useSignal(value);
  const selected = choices.find((item) => item.id === (change$ ? value : local.value)) ?? unset;
  return (
    <div class="currency-field">
      <input type="hidden" name="currency" value={selected.id} />
      <SearchPicker
        label={optional ? "Missing currency" : "Currency"}
        list="Currencies"
        placeholder="Currency code or name"
        compact={compact}
        selected={selected}
        matches={(query) => {
          const term = query.trim().toLowerCase();
          const items = choices.filter((item) => `${item.id} ${item.detail}`.toLowerCase().includes(term));
          return optional && !term ? [unset, ...items] : items;
        }}
        change$={(id) => {
          const next = id ? currency.parse(id) : undefined;
          if (change$) change$(next);
          else local.value = next;
        }}
      />
    </div>
  );
});

type AmountProps = {
  code: string;
  name: string;
  id?: string;
  initial?: number;
  max?: number;
  inputRef?: Signal<HTMLInputElement | undefined>;
};

export function AmountInput({ code, name, id, initial, max = 1_000_000_000, inputRef }: AmountProps) {
  return (
    <input
      id={id}
      ref={inputRef}
      type="text"
      name={name}
      inputMode="decimal"
      autoComplete="off"
      required
      value={initial === undefined ? undefined : formatAmount(initial, code)}
      placeholder={formatAmount(0, code)}
      onInput$={(_, el) => {
        const amount = parseAmount(el.value, code);
        el.setCustomValidity(
          !el.value || (amount && amount <= max)
            ? ""
            : `Enter a positive amount up to ${formatAmount(max, code)} with at most two decimal places.`
        );
      }}
      onChange$={(_, el) => {
        const amount = parseAmount(el.value, code);
        if (amount) el.value = formatAmount(amount, code);
      }}
    />
  );
}

type RateProps = { currency?: Currency | null; defaultCurrency?: Currency; price?: number };
export const RateField = component$(({ currency: fixed, defaultCurrency, price }: RateProps) => {
  const id = useId();
  const input = useSignal<HTMLInputElement>();
  const selected = useSignal<Currency>(defaultCurrency ?? "USD");
  const code = fixed ?? selected.value;
  return (
    <div class="rate-field">
      <label for={id}>Hourly rate</label>
      <div class="rate-input">
        {fixed ? (
          <span class="rate-currency">
            <input name="currency" type="hidden" value={fixed} />
            {fixed}
          </span>
        ) : (
          <CurrencyPicker
            compact
            value={code}
            change$={(next) => {
              if (!next) return;
              // Read using the old separators before formatting with the new ones.
              const el = input.value;
              const amount = el && parseAmount(el.value, code);
              if (el && amount) el.value = formatAmount(amount, next);
              selected.value = next;
            }}
          />
        )}
        <AmountInput id={id} inputRef={input} code={code} name="price" initial={price} />
        <span class="rate-unit">/ hour</span>
      </div>
    </div>
  );
});

export function rateFrom(form: FormData) {
  return parseAmount(field(form, "price"), field(form, "currency"));
}

type SwitchProps = { label?: string; checked: boolean; change$: (next: boolean) => void };
export function BillableSwitch({ label = "Billable by default", checked, change$ }: SwitchProps) {
  return (
    <label class="billing-switch">
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        name="billable"
        onChange$={(_, el) => change$(el.checked)}
      />
    </label>
  );
}
