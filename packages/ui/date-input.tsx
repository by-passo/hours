import { component$, sync$, useComputed$, useConstant, useId, useSignal, useTask$ } from "@qwik.dev/core";
import { dateInputFormat } from "./date-input-format.ts";
import { DatePicker } from "./date-picker.tsx";
import "./date-input.css";

type DateProps = {
  label: string;
  name?: string;
  value?: string;
  today?: string;
  min?: string;
  max?: string;
  required?: boolean;
  change$?: (day: string) => void;
};

const dates = dateInputFormat();

function readDate(text: string, { min, max }: DateProps) {
  const day = dates.parse(text);
  if (text && !day) return { day: "", error: `Enter a date as ${dates.hint}.` };
  if (day && min && day < min) return { day: "", error: `Choose ${dates.display(min)} or later.` };
  if (max && day > max) return { day: "", error: `Choose ${dates.display(max)} or earlier.` };
  return { day, error: "" };
}

export const DateInput = component$((props: DateProps) => {
  const id = useId();
  const initial = useConstant(() => dates.display(props.value ?? ""));
  const text = useSignal(initial);
  const entry = useComputed$(() => readDate(text.value, props));
  // A period shortcut can replace the date. An echo of our own edit, including
  // an empty model during partial typing, must not replace the user's text.
  useTask$(({ track }) => {
    const value = track(() => props.value);
    if (value !== undefined && value !== entry.value.day) text.value = dates.display(value);
  });
  function change(raw: string) {
    text.value = raw;
    const { day } = entry.value;
    if (day !== props.value) props.change$?.(day);
  }
  const { day, error } = entry.value;
  return (
    <div class="date-input">
      <label for={id}>{props.label}</label>
      {props.name && <input type="hidden" name={props.name} value={day} />}
      <div class="date-control">
        <input
          id={id}
          ref={(el) => {
            el.defaultValue = initial;
            el.setCustomValidity(error);
          }}
          type="text"
          value={text.value}
          required={props.required}
          placeholder={dates.hint}
          autoComplete="off"
          spellcheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          aria-keyshortcuts="Alt+ArrowDown"
          onInput$={(_, el) => {
            const raw = el.value.trim();
            if (raw && dates.parse(raw) === raw) el.value = dates.display(raw);
            change(el.value);
          }}
          onBlur$={() => {
            if (entry.value.day) text.value = dates.display(entry.value.day);
          }}
          onKeyDown$={sync$((event: KeyboardEvent, el: HTMLInputElement) => {
            if (event.altKey && event.key === "ArrowDown") {
              event.preventDefault();
              el.parentElement?.querySelector("button")?.click();
            }
          })}
          document:onReset$={(event, el) => {
            if (event.target === el.form) change(el.defaultValue);
          }}
        />
        <DatePicker
          key="calendar"
          field={props.label}
          value={day}
          today={props.today ?? new Date().toLocaleDateString("sv-SE")}
          min={props.min}
          max={props.max}
          clearable={!props.required}
          onChange$={(date) => change(dates.display(date))}
        />
      </div>
      {error && <small id={`${id}-error`}>{error}</small>}
    </div>
  );
});

type DateTimeProps = { label: string; name: string; initial?: string; seconds?: boolean };

// Keep the native segmented clock and the original local timestamp FormData
// contract. Changing just the day must not round seconds or convert time zones.
export const DateTimeInput = component$(({ label, name, initial = "", seconds }: DateTimeProps) => {
  const day = useSignal(initial.slice(0, 10));
  const time = useSignal(initial.slice(11));
  return (
    <div class="date-time">
      <DateInput key="day" label={`${label} date`} required value={day.value} change$={(date) => (day.value = date)} />
      <label>
        {label} time
        <input
          type="time"
          required
          step={seconds ? 1 : undefined}
          ref={(el) => {
            el.defaultValue = initial.slice(11);
          }}
          onInput$={(_, el) => (time.value = el.value)}
          document:onReset$={(event, el) => {
            if (event.target === el.form) time.value = el.defaultValue;
          }}
        />
      </label>
      <input type="hidden" name={name} value={day.value && time.value ? `${day.value}T${time.value}` : ""} />
    </div>
  );
});
