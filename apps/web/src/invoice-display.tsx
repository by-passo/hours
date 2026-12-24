import { component$, sync$, useSignal } from "@qwik.dev/core";
import type { InvoiceDisplay, InvoiceField } from "../../../packages/contracts/invoice.ts";
import { Select } from "../../../packages/ui/select.tsx";
import { DotsSixVertical, Icon, X } from "../../../packages/ui/icon.tsx";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import { InvoiceTasks } from "./invoice-tasks.tsx";
import type { WorkRow } from "./invoice-work.ts";

const names: Record<InvoiceField, string> = {
  project: "Project",
  task: "Task",
  description: "Description",
  tags: "Tags",
  date: "Date",
  user: "User"
};
const modes = [
  { id: "single", label: "Single item (combine all hours into one line)" },
  { id: "detailed", label: "Detailed (list each time entry as one line)" },
  { id: "grouped", label: "Grouped (combine hours by project, user or date)" }
] as const;
const primary = ["project", "user", "date"] as const;
const secondary = ["project", "task", "date", "user", "description"] as const;
const option = (id: InvoiceField) => ({ id, label: names[id] });
export const initialDisplay: InvoiceDisplay = {
  mode: "single",
  primary: "project",
  fields: (Object.keys(names) as InvoiceField[]).map((field) => ({
    field,
    visible: field !== "user" && field !== "tags"
  })),
  rows: []
};

export type Details = Pick<InvoiceDisplay["rows"][number], "tags" | "description">;

export function displaySelection(
  display: InvoiceDisplay,
  selected: WorkRow[],
  issuer: string,
  details: Map<string, Details>
): InvoiceDisplay {
  const fields =
    display.mode === "grouped"
      ? [display.primary, display.secondary]
      : display.fields.filter((item) => item.visible).map((item) => item.field);
  const rows = selected.map(({ entry, name, task, day }) => {
    const { description, tags } = details.get(entry.id) ?? {};
    // Imported person can contain an email. The solo pilot has exactly one
    // public identity. Private Timesheet memos are never a fallback.
    const values = { project: name, user: issuer, date: day, task, description, tags };
    const label = fields
      .map(
        (field) =>
          field && (values[field]?.trim() || (display.mode === "grouped" ? "No " + names[field].toLowerCase() : ""))
      )
      .filter(Boolean)
      .join(" · ");
    return {
      id: entry.id,
      seconds: entry.end! - entry.start,
      label: display.mode === "single" ? "" : label || "Services",
      description,
      tags
    };
  });
  return { ...display, rows };
}

type Props = {
  display: InvoiceDisplay;
  change$: (value: InvoiceDisplay) => void;
  rows: WorkRow[];
  selected: Set<string>;
  total: number;
  currency: string;
  zone: string;
  select$: (checked: Set<string>) => void;
  details: Map<string, Details>;
  detail$: (id: string, change: Details) => void;
};

export const InvoiceDisplayControls = component$(
  ({ display, change$, rows, selected, total, currency, zone, select$, details, detail$ }: Props) => {
    const dialog = useSignal<HTMLDialogElement>();
    const open = useSignal(false);
    const dragging = useSignal(-1);
    const { mode, fields } = display;
    function move(from: number, to: number) {
      if (from === to || from < 0 || to < 0 || to >= fields.length) return;
      const next = [...fields];
      next.splice(to, 0, ...next.splice(from, 1));
      change$({ ...display, fields: next });
    }
    return (
      <div class="invoice-display">
        <div class="row invoice-work-title">
          <h2>Billable work</h2>
          <button
            type="button"
            aria-haspopup="dialog"
            onClick$={(_, el) => {
              el.focus({ preventScroll: true });
              open.value = true;
              dialog.value?.showModal();
            }}
          >
            Review entries
          </button>
        </div>
        <Select
          key="display"
          label="Display time"
          showLabel
          options={modes}
          value={mode}
          change$={(id) => change$({ ...display, mode: modes.find((item) => item.id === id)!.id })}
        />
        {mode === "grouped" && (
          <div class="invoice-pair">
            <Select
              key="group"
              label="Group by"
              showLabel
              options={primary.map(option)}
              value={display.primary}
              change$={(id) =>
                change$({
                  ...display,
                  primary: primary.find((field) => field === id)!,
                  secondary: id === display.secondary ? undefined : display.secondary
                })
              }
            />
            <Select
              key="then"
              label="Then by"
              showLabel
              options={[
                { id: "", label: "(None)" },
                ...secondary.filter((field) => field !== display.primary).map(option)
              ]}
              value={display.secondary ?? ""}
              change$={(id) => change$({ ...display, secondary: secondary.find((field) => field === id) })}
            />
          </div>
        )}
        {mode === "detailed" && (
          <div class="invoice-options">
            <strong>Show in invoice</strong>
            <div class="field-pills">
              {fields.map(({ field, visible }, index) => (
                <span
                  class="field-pill"
                  key={field}
                  draggable
                  onDragStart$={() => (dragging.value = index)}
                  onDragEnd$={() => (dragging.value = -1)}
                  onDragOver$={sync$((event: DragEvent) => event.preventDefault())}
                  preventdefault:drop
                  onDrop$={() => {
                    move(dragging.value, index);
                    dragging.value = -1;
                  }}
                >
                  <label>
                    <input
                      type="checkbox"
                      checked={visible}
                      onChange$={(_, el) =>
                        change$({
                          ...display,
                          fields: fields.map((item) => (item.field === field ? { ...item, visible: el.checked } : item))
                        })
                      }
                    />
                    {names[field]}
                  </label>
                  <Tooltip
                    aria-label={`Move ${names[field]} field`}
                    tip="Drag to reorder or click to move forward"
                    onClick$={() => move(index, (index + 1) % fields.length)}
                  >
                    <Icon icon={DotsSixVertical} />
                  </Tooltip>
                </span>
              ))}
            </div>
          </div>
        )}
        {mode !== "single" && (
          <small>
            Review entries to add public descriptions and tags. User shows the issuer’s name. Private memos stay hidden.
          </small>
        )}
        {!rows.length && <small>No available sessions in this period.</small>}
        <dialog
          class="workspace-dialog entry-dialog"
          ref={dialog}
          aria-label="Review entries"
          onClose$={() => (open.value = false)}
        >
          <div class="row">
            <h2>Review entries</h2>
            <Tooltip tip="Close review" onClick$={() => dialog.value?.close()}>
              <Icon icon={X} />
            </Tooltip>
          </div>
          {open.value && (
            <InvoiceTasks
              rows={rows}
              selected={selected}
              total={total}
              zone={zone}
              currency={currency}
              change$={select$}
              details={details}
              detail$={detail$}
            />
          )}
          <div class="row dialog-actions">
            <small>
              {rows.filter((row) => selected.has(row.entry.id)).length} of {rows.length} entries selected
            </small>
            <button class="primary" onClick$={() => dialog.value?.close()}>
              Done
            </button>
          </div>
        </dialog>
      </div>
    );
  }
);
