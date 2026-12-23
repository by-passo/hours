import { component$, useSignal } from "@qwik.dev/core";
import type { Entry } from "../contracts/index.ts";
import { duration } from "../tracking/index.ts";
import { field, formHandler, ink, money, now, target, type Send } from "./common.tsx";
import { Check, CurrencyDollar, Icon, Play, Plus, Stop, X } from "./icon.tsx";
import { Select } from "./select.tsx";
import { Tooltip } from "./tooltip.tsx";
import "./timer.css";

type Rate = { id: string; name: string; price?: number };
export type TimerData = {
  projects: {
    id: string;
    name: string;
    color: string;
    client?: string | null;
    rates: Rate[];
    billableByDefault?: boolean;
  }[];
  clients?: { id: string; name: string; currency: string | null }[];
  entries: Entry[];
};

export const Timer = component$(({ data, send, manual }: { data: TimerData; send: Send; manual?: boolean }) => {
  const active = data.entries.find((e) => !e.end);
  const selected = useSignal(active?.project ?? data.projects[0]?.id);
  const rateId = useSignal<string>();
  const billable = useSignal<boolean>();
  const adding = useSignal(false);
  const busy = useSignal(false);
  const project = data.projects.find((p) => p.id === (active?.project ?? selected.value)) ?? data.projects[0];
  if (!project) return <p class="timer-empty">Add a project to start tracking.</p>;
  const rate = project.rates.find((r) => r.id === (active?.rate ?? rateId.value)) ?? project.rates[0];
  const client = data.clients?.find((c) => c.id === project.client);
  // The popup is granted rate names only. Never guess a currency or price.
  const rateLabel = (r: Rate) => (client?.currency && r.price ? `${money(r.price, client.currency, true)}/h` : r.name);
  const priced = active?.billable ?? (!!rate && (billable.value ?? project.billableByDefault ?? true));
  const action = active ? "Stop timer" : adding.value ? "Save entry" : "Start timer";
  return (
    <form
      key={active?.id ?? "compose"}
      class="composer"
      data-running={String(!!active)}
      preventdefault:submit
      onSubmit$={formHandler(async (f, el) => {
        if (busy.value) return;
        busy.value = true;
        if (active) {
          await send("stop_timer", target(active));
        } else {
          const work = { project: project.id, rate: rate?.id ?? null, billable: priced, memo: field(f, "memo") };
          const start = Date.parse(field(f, "start")) / 1000;
          const saved = adding.value
            ? await send("add_entry", { ...work, start, end: start + Number(field(f, "minutes")) * 60 })
            : await send("start_timer", work);
          if (saved) {
            adding.value = false;
            billable.value = undefined;
            el.reset();
          }
        }
        busy.value = false;
      })}
    >
      {active ? (
        <strong class="timer-memo">{active.memo || "Untitled"}</strong>
      ) : (
        <input
          class="timer-memo"
          name="memo"
          maxLength={500}
          placeholder="What are you working on?"
          aria-label="Description"
        />
      )}
      <div class="timer-choices">
        <div class="timer-project" style={{ background: project.color, color: ink(project.color) }}>
          {active ? (
            <span>{project.name}</span>
          ) : (
            <Select
              label="Project"
              value={project.id}
              display={project.name}
              change$={(id) => {
                selected.value = id;
                rateId.value = undefined;
                billable.value = undefined;
              }}
              options={data.projects.map((p) => {
                const owner = data.clients?.find((c) => c.id === p.client);
                return { id: p.id, label: owner ? `${p.name} · ${owner.name}` : p.name };
              })}
            />
          )}
        </div>
        {priced && project.rates.length > 1 && (
          <div class="timer-rate">
            {active ? (
              <span>{rate.name}</span>
            ) : (
              <Select
                key={project.id}
                label="Rate"
                value={rate.id}
                display={rateLabel(rate)}
                change$={(id) => (rateId.value = id)}
                options={project.rates.map((r) => ({
                  id: r.id,
                  label: r.price && client ? `${r.name} · ${rateLabel(r)}` : r.name
                }))}
              />
            )}
          </div>
        )}
        {rate && (
          <Tooltip
            key="billable"
            class="timer-billable"
            aria-label="Billable"
            aria-pressed={priced}
            disabled={!!active}
            tip={priced ? "Billable" : "Non-billable"}
            onClick$={() => (billable.value = !priced)}
          >
            <Icon icon={CurrencyDollar} />
          </Tooltip>
        )}
      </div>
      {!active && adding.value && (
        <label>
          Local start
          <input required type="datetime-local" name="start" />
        </label>
      )}
      <div class="timer-clock">
        {active ? (
          <time data-start={active.start}>{duration(Math.max(0, now() - active.start))}</time>
        ) : adding.value ? (
          <label class="row">
            <input required type="number" min="1" name="minutes" /> Minutes
          </label>
        ) : (
          <span>00:00:00</span>
        )}
        <Tooltip key="action" type="submit" class="timer-action primary" tip={action} disabled={busy.value}>
          <Icon icon={active ? Stop : adding.value ? Check : Play} size={17} />
        </Tooltip>
      </div>
      {!active && manual && (
        <button class="timer-manual" type="button" onClick$={() => (adding.value = !adding.value)}>
          <Icon icon={adding.value ? X : Plus} size={14} />
          {adding.value ? "Cancel manual entry" : "Manual entry"}
        </button>
      )}
    </form>
  );
});
