import { component$, Fragment, useSignal } from "@qwik.dev/core";
import { periodOf, type Cycle, type Schedule } from "../../../packages/billing/calendar.ts";
import { DateInput } from "../../../packages/ui/date-input.tsx";
import { CalendarDots, Icon, Pencil } from "../../../packages/ui/icon.tsx";
import { Select } from "../../../packages/ui/select.tsx";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import { cycleLabels, periodLabel } from "./period-labels.ts";

const cycles = Object.entries(cycleLabels).map(([id, label]) => ({ id, label }));

type CycleProps = { cycle: Cycle; anchor?: string; today: string; change$: (cycle: Cycle) => void };

export const CycleFields = component$(({ cycle, anchor, today, change$ }: CycleProps) => {
  const firstReview = useSignal(anchor ?? "");
  return (
    <Fragment key="cycle">
      <Select
        key="schedule"
        label="Billing cycle"
        showLabel
        options={cycles}
        value={cycle}
        change$={(value) => change$(value as Cycle)}
      />
      {cycle === "fortnightly" && (
        <DateInput
          key="anchor"
          label="First review date"
          name="anchor"
          today={today}
          value={firstReview.value}
          change$={(day) => (firstReview.value = day)}
          required
        />
      )}
    </Fragment>
  );
});

type ChipProps = { schedule?: Schedule; today: string; edit$: () => void };

export function CycleChip({ schedule, today, edit$ }: ChipProps) {
  const label = cycleLabels[schedule?.cycle ?? "off"];
  const period = schedule ? `Current billing period: ${periodLabel(periodOf(today, schedule))}` : "Manual billing";
  return (
    <Tooltip
      class="project-cycle-chip"
      tip={`${period}\nClick to edit`}
      aria-label={`Edit billing cycle: ${label}`}
      onClick$={edit$}
    >
      <span q:slot="detail">
        {period}
        <br />
        Click to edit
      </span>
      <Icon icon={CalendarDots} size={15} />
      {label}
      <Icon icon={Pencil} size={13} />
    </Tooltip>
  );
}
