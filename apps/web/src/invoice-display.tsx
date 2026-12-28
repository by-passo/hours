import { component$, useSignal } from "@qwik.dev/core";
import { invoiceFields, type InvoiceDisplay, type InvoiceField } from "../../../packages/contracts/invoice.ts";
import { Icon, X } from "../../../packages/ui/icon.tsx";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import { SegmentedTabs } from "../../../packages/ui/primitives.tsx";
import { InvoiceFieldEditor } from "./invoice-description.tsx";
import { InvoiceTasks } from "./invoice-tasks.tsx";
import type { WorkRow } from "./invoice-work.ts";
import { lineFields, names } from "./invoice-fields.ts";
import { setChecked } from "./selection.ts";

const modes = [
  { value: "single", label: "Single line" },
  { value: "detailed", label: "Per entry" },
  { value: "grouped", label: "Grouped" }
] as const;
const option = (value: InvoiceField) => ({ value, label: names[value] });
type Props = {
  display: InvoiceDisplay;
  change$: (value: InvoiceDisplay) => void;
  rows: WorkRow[];
  omitted: Set<string>;
  total: number;
  currency: string;
  zone: string;
  omit$: (omitted: Set<string>) => void;
  taskNames: Map<string, string>;
  rename$: (ids: string[], name: string) => void;
};

export const InvoiceDisplayControls = component$(
  ({ display, change$, rows, omitted, total, currency, zone, omit$, taskNames, rename$ }: Props) => {
    const dialog = useSignal<HTMLDialogElement>();
    const open = useSignal(false);
    const { mode, fields } = display;
    const excluded = rows.filter(({ entry }) => omitted.has(entry.id)).length;
    // The solo issuer is identical on every entry. Keep older choices readable.
    const groups = invoiceFields.filter(
      (field) => field !== "user" || display.primary === field || display.secondary === field
    );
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
        <div class="invoice-options">
          <strong>Invoice lines</strong>
          <SegmentedTabs
            label="Invoice lines"
            items={modes}
            value={mode}
            onChange$={(mode) => change$({ ...display, mode })}
          />
        </div>
        {mode === "grouped" && (
          <div class="invoice-grouping">
            <div class="invoice-options">
              <strong>Group by</strong>
              <SegmentedTabs
                label="Group by"
                items={groups.map(option)}
                value={display.primary}
                onChange$={(primary) =>
                  change$({
                    ...display,
                    primary,
                    secondary: primary === display.secondary ? undefined : display.secondary
                  })
                }
              />
            </div>
            <div class="invoice-options">
              <strong>Then by</strong>
              <SegmentedTabs<InvoiceField | "">
                label="Then by"
                items={[
                  { value: "", label: "None" },
                  ...groups.filter((field) => field !== display.primary).map(option)
                ]}
                value={display.secondary ?? ""}
                onChange$={(secondary) => change$({ ...display, secondary: secondary || undefined })}
              />
            </div>
          </div>
        )}
        {mode === "detailed" && (
          <InvoiceFieldEditor
            key="line-fields"
            fields={fields}
            change$={(fields: InvoiceDisplay["fields"]) => change$({ ...display, fields })}
          />
        )}
        {lineFields(display).includes("task") ? (
          <small>Task uses Timesheet text. Change the invoice wording in Review entries.</small>
        ) : (
          mode === "detailed" && <small>Turn on Task to include Timesheet text.</small>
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
              omitted={omitted}
              total={total}
              zone={zone}
              currency={currency}
              omit$={omit$}
              taskNames={taskNames}
              rename$={rename$}
            />
          )}
          <div class="row dialog-actions">
            <small aria-live="polite">
              {rows.length - excluded} included{excluded > 0 && ` · ${excluded} omitted`}
            </small>
            <button
              type="button"
              disabled={!rows.length}
              onClick$={() =>
                omit$(
                  setChecked(
                    omitted,
                    rows.map(({ entry }) => entry.id),
                    !excluded
                  )
                )
              }
            >
              {excluded ? "Restore all" : "Omit all"}
            </button>
            {/* Finish a focused rename on close. Blurring on pointer down
                would resize the dialog before the click can reach Done. */}
            <button class="primary" preventdefault:mousedown onClick$={() => dialog.value?.close()}>
              Done
            </button>
          </div>
        </dialog>
      </div>
    );
  }
);
