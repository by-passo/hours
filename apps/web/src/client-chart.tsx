import { component$, useSignal } from "@qwik.dev/core";
import { localDay } from "../../../packages/tracking/index.ts";
import { money } from "../../../packages/ui/money.ts";
import { SegmentedTabs } from "../../../packages/ui/primitives.tsx";
import { clientActivity, type ClientRow } from "./client-activity.ts";
import { chartDate, periodUnit, timeLabel } from "./period-labels.ts";
import { ChartRange, ProjectChart } from "./project-chart.tsx";

const metrics = [
  { value: "tracked", label: "Time tracked" },
  { value: "billed", label: "Billed" }
] as const;

type Props = { row: ClientRow; at: number; zone: string };

export const ClientChart = component$(({ row, at, zone }: Props) => {
  const metric = useSignal<"tracked" | "billed">("tracked");
  const hidden = useSignal<"bars" | "total">();
  const offset = useSignal(0);
  const selected = useSignal<number>();
  const { periods, cycle, hasEarlier } = clientActivity(row, at, zone, offset.value);
  const unit = periodUnit(cycle);
  const billed = metric.value === "billed";
  const currency = billed ? (row.client.currency ?? undefined) : undefined;
  const values = periods.map((period) => period[metric.value]);
  const total = values.reduce((sum, n) => sum + n, 0);
  const historical = periods.reduce((sum, p) => sum + p.historical, 0);
  const index = periods.findIndex((p) => p.start === selected.value);
  const labels = periods.map((p) => chartDate(p.from, cycle));
  const bars = hidden.value !== "bars";
  const running = hidden.value !== "total";
  return (
    <div class="client-chart">
      <div class="row">
        <SegmentedTabs
          label={`Chart for ${row.client.name}`}
          items={metrics}
          value={metric.value}
          onChange$={(next) => {
            metric.value = next;
            selected.value = undefined;
          }}
        />
        <ChartRange
          periods={periods}
          today={localDay(at, zone)}
          unit={unit}
          hasEarlier={hasEarlier}
          offset={offset}
          selected={selected}
        />
      </div>
      {total > 0 ? (
        <div key="plot">
          <div class="row client-chart-summary">
            <strong aria-live="polite">{currency ? money(total, currency) : timeLabel(total)}</strong>
            <div class="client-legend" role="group" aria-label="Chart series">
              <button
                type="button"
                aria-pressed={bars}
                disabled={!running}
                onClick$={() => (hidden.value = bars ? "bars" : undefined)}
              >
                <i class="client-bar-key" />
                Per {unit}
              </button>
              <button
                type="button"
                aria-pressed={running}
                disabled={!bars}
                onClick$={() => (hidden.value = running ? "total" : undefined)}
              >
                <i class="client-line-key" />
                Running total
              </button>
            </div>
          </div>
          <ProjectChart
            label={billed ? "Billed" : "Time tracked"}
            labels={labels}
            values={values}
            currency={currency}
            mode="progress"
            hiddenSeries={hidden.value}
            selected={index}
            select$={(i) => (selected.value = index === i ? undefined : periods[i].start)}
          />
          {currency && historical > 0 && <small>Includes {money(historical, currency)} in historical invoices</small>}
        </div>
      ) : (
        <div key="empty" class="client-chart-empty">
          <span role="status">
            {billed && !currency
              ? "Billing is off for this client"
              : billed
                ? "No invoices issued in this period"
                : "No time tracked in this period"}
          </span>
        </div>
      )}
    </div>
  );
});
