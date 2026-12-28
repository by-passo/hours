import { component$, useId, type Signal } from "@qwik.dev/core";
import type { Period } from "../../../packages/billing/calendar.ts";
import { CaretLeft, CaretRight, Icon } from "../../../packages/ui/icon.tsx";
import { duration } from "../../../packages/tracking/index.ts";
import { money } from "../../../packages/ui/money.ts";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import { rangeLabel } from "./period-labels.ts";
import "./projects.css";

type RangeProps = {
  periods: Period[];
  today: string;
  unit: string;
  hasEarlier: boolean;
  offset: Signal<number>;
  selected: Signal<number | undefined>;
};

export function ChartRange({ periods, today, unit, hasEarlier, offset, selected }: RangeProps) {
  const navigable = hasEarlier || offset.value < 0;
  const move = (delta: number) => {
    offset.value += delta * periods.length;
    selected.value = undefined;
  };
  return (
    <div class="project-range">
      {navigable && (
        <Tooltip tip={`Earlier ${unit}s`} disabled={!hasEarlier} onClick$={() => move(-1)}>
          <Icon icon={CaretLeft} />
        </Tooltip>
      )}
      <span aria-live="polite">{rangeLabel(periods[0], today, periods.at(-1))}</span>
      {navigable && (
        <Tooltip tip={`Later ${unit}s`} disabled={!offset.value} onClick$={() => move(1)}>
          <Icon icon={CaretRight} />
        </Tooltip>
      )}
    </div>
  );
}

type ChartProps = {
  label: string;
  labels: string[];
  values: number[]; // Minor units with a currency, integer seconds otherwise.
  currency?: string;
  mode?: "line" | "bars" | "progress";
  hiddenSeries?: "bars" | "total";
  selected?: number;
  select$: (index: number) => void;
};

function scale(values: number[], currency?: string) {
  const peak = Math.max(...values, currency ? 100 : 1);
  const unit = currency ? 1 : peak >= 3600 ? 3600 : peak >= 60 ? 60 : 1;
  const interval = peak / unit / 3;
  const base = 10 ** Math.floor(Math.log10(interval));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => base * n >= interval)! * base;
  const spacing = currency ? Math.max(1, Math.ceil(step)) : step;
  const suffix = unit === 3600 ? "h" : unit === 60 ? "m" : "s";
  const ticks = [3, 2, 1, 0].map((i) =>
    currency ? money(i * spacing, currency, true) : `${Number((i * spacing).toFixed(2))}${suffix}`
  );
  return { ticks, ceiling: 3 * spacing * unit };
}

// The plot needs no workspace data. Button centers and SVG coordinates share
// one evenly spaced grid so points stay circular as the viewport changes.
export const ProjectChart = component$(
  ({ label, labels, values, currency, mode = "line", hiddenSeries, selected, select$ }: ChartProps) => {
    const gradient = useId();
    const bars = mode === "bars" || (mode === "progress" && hiddenSeries !== "bars");
    const running = mode === "progress" && hiddenSeries !== "total";
    const line = mode === "line" || running;
    // On a progress chart the bars are individual periods. The line adds
    // those same amounts, on the same scale, from the start of the shown range.
    let sum = 0;
    const series = running ? values.map((v) => (sum += v)) : values;
    const { ticks, ceiling } = scale(series, currency);
    const points = series.map((v, i) => ({ x: (100 * (i + 0.5)) / values.length, y: 100 * (1 - v / ceiling) }));
    const path = points.map(({ x, y }) => `${x},${y}`).join(" ");
    const format = (value: number) => (currency ? money(value, currency) : duration(value));
    const detail = (i: number) =>
      [
        labels[i],
        (bars || !running) && `${format(values[i])} · ${label}`,
        running && `${format(series[i])} running total`
      ]
        .filter(Boolean)
        .join(" · ");
    if (!points.length) return null;
    return (
      <div class="project-chart" role="group" aria-label={label}>
        <div class="project-scale" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick}>{tick}</span>
          ))}
        </div>
        <div class="project-plot">
          <div class="project-grid" aria-hidden="true">
            {ticks.map((tick) => (
              <span key={tick} />
            ))}
          </div>
          {line && (
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {mode === "line" && (
                <defs>
                  <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="currentColor" stop-opacity=".16" />
                    <stop offset="100%" stop-color="currentColor" stop-opacity=".01" />
                  </linearGradient>
                </defs>
              )}
              {mode === "line" && (
                <polygon points={`${points[0].x},100 ${path} ${points.at(-1)!.x},100`} fill={`url(#${gradient})`} />
              )}
              <polyline
                points={path}
                stroke="currentColor"
                stroke-width="2.25"
                stroke-linejoin="round"
                vector-effect="non-scaling-stroke"
                fill="none"
              />
            </svg>
          )}
          {points.map(({ y }, i) => {
            const last = i === points.length - 1;
            return (
              <Tooltip
                key={i}
                tip={detail(i)}
                aria-pressed={selected === i}
                class={last ? "project-latest" : undefined}
                onClick$={() => select$(i)}
              >
                {bars && <span class="project-bar" style={{ height: `${(100 * values[i]) / ceiling}%` }} />}
                {(line || (mode === "bars" && last)) && <span class="project-point" style={{ top: `${y}%` }} />}
                <span class="project-date">{labels[i]}</span>
              </Tooltip>
            );
          })}
        </div>
        {mode === "progress" && selected !== undefined && selected >= 0 && (
          <small class="project-chart-detail" role="status">
            {detail(selected)}
          </small>
        )}
      </div>
    );
  }
);
