import { sync$, type JSXChildren } from "@qwik.dev/core";
import type { Project } from "../contracts/index.ts";
import { duration } from "../tracking/index.ts";
import { ink } from "./common.tsx";
import { Icon } from "./icon.tsx";
import { Tooltip } from "./tooltip.tsx";
import "./primitives.css";

type HeadingProps = { title: string; level?: 1 | 2; subtitle?: string; children?: JSXChildren };

export function SectionHeading({ title, level = 2, subtitle, children }: HeadingProps) {
  const Heading = level === 1 ? "h1" : "h2";
  return (
    <header class="ui-heading">
      <div>
        <Heading>{title}</Heading>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {children && <div class="ui-actions">{children}</div>}
    </header>
  );
}

type TabsProps<T extends string> = {
  label: string;
  items: readonly { value: T; label: string; icon?: string }[];
  value: T;
  onChange$: (value: T) => void;
  variant?: "segmented" | "underline";
};

// Filters and chart metrics change one view, not a set of independent ARIA tabpanels.
export function SegmentedTabs<T extends string>({
  label,
  items,
  value,
  onChange$,
  variant = "segmented"
}: TabsProps<T>) {
  if (!items.length) return null;
  const active = items.find((item) => item.value === value) ?? items[0];
  return (
    <div
      class="ui-tabs"
      data-variant={variant}
      role="group"
      aria-label={label}
      onKeyDown$={sync$((event: KeyboardEvent, group: HTMLDivElement) => {
        if (event.altKey || event.ctrlKey || event.metaKey || !(event.target instanceof HTMLButtonElement)) return;
        const buttons = Array.from(group.querySelectorAll("button"));
        const current = buttons.indexOf(event.target);
        let next;
        switch (event.key) {
          case "ArrowLeft":
          case "ArrowUp":
            next = buttons.at(current - 1);
            break;
          case "ArrowRight":
          case "ArrowDown":
            next = buttons[(current + 1) % buttons.length];
            break;
          case "Home":
            next = buttons[0];
            break;
          case "End":
            next = buttons.at(-1);
            break;
          default:
            return;
        }
        event.preventDefault();
        next?.focus();
        next?.click();
      })}
    >
      {items.map((item) => {
        const props = {
          "aria-pressed": item === active,
          tabIndex: item === active ? 0 : -1,
          onClick$: () => onChange$(item.value)
        };
        return item.icon ? (
          <Tooltip key={item.value} tip={item.label} {...props}>
            <Icon icon={item.icon} size={18} />
          </Tooltip>
        ) : (
          <button key={item.value} type="button" {...props}>
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

export function ProjectChip({ project }: { project: Pick<Project, "name" | "color"> }) {
  return (
    <span class="ui-project-chip" style={{ backgroundColor: project.color, color: ink(project.color) }}>
      {project.name}
    </span>
  );
}

type BudgetProps = { spent: number; budget: number | null; label?: string };

export function BudgetMeter({ spent, budget, label = "Budget used" }: BudgetProps) {
  if (budget === null || budget <= 0) return <small>No budget</small>;
  const used = Math.min(spent, budget);
  const difference = Math.abs(budget - spent);
  const time = difference % 3600 === 0 ? `${difference / 3600} h` : duration(difference);
  const balance = `${time} ${spent > budget ? "over" : "remaining"}`;
  return (
    <span
      class="ui-budget"
      data-over={spent > budget}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={budget}
      aria-valuenow={used}
      aria-valuetext={`${duration(spent)} of ${duration(budget)}, ${balance}`}
    >
      <span class="ui-budget-track">
        <span style={{ width: `${(100 * used) / budget}%` }} />
      </span>
      {balance}
    </span>
  );
}

type StatusProps = { label: string; tone?: "neutral" | "info" | "warning" | "success" | "danger" };

export function StatusPill({ label, tone = "neutral" }: StatusProps) {
  return (
    <span class="ui-status" data-tone={tone}>
      {label}
    </span>
  );
}

type EmptyProps = { title: string; description?: string; children?: JSXChildren };

export function EmptyState({ title, description, children }: EmptyProps) {
  return (
    <div class="ui-empty">
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {children && <div class="ui-actions">{children}</div>}
    </div>
  );
}
