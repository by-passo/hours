import { component$, useSignal, useTask$ } from "@qwik.dev/core";
import { shift } from "../../../packages/billing/calendar.ts";
import { DatePicker } from "../../../packages/ui/date-picker.tsx";
import { Select } from "../../../packages/ui/select.tsx";
import { fullDate } from "./period-labels.ts";

const hint = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "long",
  month: "short",
  day: "numeric",
  year: "numeric"
});

type Props = {
  today: string;
  issueDate: string;
  due: string;
  terms: number;
  change$: (dates: { issueDate: string; due: string }) => void;
};

const DateChoice = component$(
  (props: {
    value: string;
    today: string;
    min?: string;
    label: string;
    options: { id: string; label: string }[];
    change$: (date: string) => void;
  }) => {
    const root = useSignal<HTMLDivElement>();
    const transition = useSignal({ date: props.value, previous: "" });
    useTask$(({ track }) => {
      const date = track(() => props.value);
      if (date !== transition.value.date) transition.value = { date, previous: transition.value.date };
    });
    const { value, label, options, change$, today, min } = props;
    const previous = transition.value.previous;
    return (
      <div class="invoice-date-choice" ref={root}>
        <Select
          label={label}
          showLabel
          options={[...options, { id: "custom", label: "Custom date…" }]}
          value={value}
          display={options.find((item) => item.id === value)?.label ?? fullDate.format(new Date(value))}
          change$={(id) => {
            if (id === "custom") root.value?.querySelector<HTMLButtonElement>(".date-trigger")?.click();
            else change$(id);
          }}
        />
        <div class="invoice-date-hint" aria-live="polite">
          <DatePicker field={label} today={today} min={min} value={value} onChange$={change$} />
          <small key={value}>
            {previous && <span aria-hidden="true">{hint.format(new Date(previous))}</span>}
            <time dateTime={value}>{hint.format(new Date(value))}</time>
          </small>
        </div>
      </div>
    );
  }
);

export const InvoiceDates = component$(({ today, issueDate, due, terms, change$ }: Props) => {
  const offsets = [...new Set([0, 7, 10, 14, 30, 45, 60, terms])].sort((a, b) => a - b);
  const issues = [
    { id: today, label: "Today" },
    { id: shift(today, -1), label: "Yesterday" },
    { id: shift(today, 1), label: "Tomorrow" },
    { id: shift(today, -7), label: "One week ago" }
  ];
  const deadlines = offsets.map((days) => ({
    id: shift(issueDate, days),
    label: days
      ? `${days} day${days === 1 ? "" : "s"} from ${issueDate === today ? "today" : "issue"}`
      : "On issue date"
  }));
  return (
    <div class="invoice-pair invoice-terms">
      <DateChoice
        key="issue"
        label="Issue date"
        today={today}
        value={issueDate}
        options={issues}
        change$={(date) => {
          const days = (Date.parse(due) - Date.parse(issueDate)) / 86400000;
          change$({ issueDate: date, due: shift(date, days < 0 ? terms : days) });
        }}
      />
      <DateChoice
        key="due"
        label="Due date"
        today={today}
        min={issueDate}
        value={due}
        options={deadlines}
        change$={(date) => change$({ issueDate, due: date })}
      />
    </div>
  );
});
