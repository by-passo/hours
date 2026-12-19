import { component$, useSignal } from "@qwik.dev/core";
import type { Entry, Work, Workspace } from "../contracts/index.ts";
import { duration } from "../tracking/index.ts";
import "./styles.css";

export const now = () => Math.floor(Date.now() / 1000);
export const money = (amount: number, currency: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount / 100);
export function ink(color: string) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "black" : "white";
}
export type Theme = Workspace["theme"]["mode"];
export function theme(mode: Theme, change: (mode: Theme) => void) {
  document.documentElement.dataset.theme = mode;
  return (
    <select class="appearance" aria-label="Appearance" value={mode} onChange$={(_, el) => change(el.value as Theme)}>
      <option value="system">System</option>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
  );
}
export const logo = () => (
  <strong class="logo">
    <span />
    Passo Hours
  </strong>
);
export const field = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};
export function formHandler(fn: (data: FormData, form: HTMLFormElement) => void) {
  return (_: SubmitEvent, form: HTMLFormElement) => fn(new FormData(form), form);
}
export function workFrom(entry: Entry): Work {
  const { memo, rate, billable, project } = entry;
  return { memo, rate, billable, project };
}
export const target = (item: { id: string; revision: number }) => ({ id: item.id, revision: item.revision });
export type Send = (action: string, input: unknown) => Promise<boolean>;
export type TimerData = {
  projects: { id: string; name: string; color: string; rates: { id: string; name: string; price?: number }[] }[];
  entries: Entry[];
};
export const Timer = component$(({ data, send, manual }: { data: TimerData; send: Send; manual?: boolean }) => {
  const active = data.entries.find((e) => !e.end);
  const selected = useSignal(active?.project ?? data.projects[0]?.id);
  const project = data.projects.find((p) => p.id === selected.value) ?? data.projects[0];
  const adding = useSignal(false);
  if (!project) return <p>Add a project to start tracking.</p>;
  return (
    <div class="composer">
      {active ? (
        <>
          <div class="row">
            <span class="live" />
            Tracking <time data-start={active.start}>{duration(now() - active.start)}</time>
          </div>
          <strong>{active.memo || "Untitled"}</strong>
          <small>{data.projects.find((p) => p.id === active.project)?.name}</small>
          <button class="primary" onClick$={() => send("stop_timer", target(active))}>
            ■　Stop timer
          </button>
        </>
      ) : (
        <form
          preventdefault:submit
          onSubmit$={formHandler(async (f, el) => {
            const work = {
              project: project.id,
              rate: field(f, "rate"),
              billable: f.has("billable"),
              memo: field(f, "memo")
            };
            const start = Date.parse(field(f, "start")) / 1000;
            if (
              await send(
                adding.value ? "add_entry" : "start_timer",
                adding.value ? { ...work, start, end: start + Number(field(f, "minutes")) * 60 } : work
              )
            ) {
              adding.value = false;
              el.querySelector<HTMLInputElement>("[name=memo]")!.value = "";
            }
          })}
        >
          <input name="memo" placeholder="What are you working on?" aria-label="Description" />
          <select aria-label="Project" value={project.id} onChange$={(_, el) => (selected.value = el.value)}>
            {data.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <div class="row">
            <select key={project.id} aria-label="Rate" name="rate">
              {project.rates.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name + (r.price ? ` · ${(r.price / 100).toFixed(2)}/h` : "")}
                </option>
              ))}
            </select>
            <label class="row">
              <input type="checkbox" name="billable" checked />
              Billable
            </label>
          </div>
          {adding.value && (
            <>
              <label>
                Local start
                <input required type="datetime-local" name="start" />
              </label>
              <label>
                Minutes
                <input required type="number" min="1" name="minutes" />
              </label>
            </>
          )}
          <button class="primary">{adding.value ? "Save entry" : "▶　Start timer"}</button>
          {manual && (
            <button type="button" onClick$={() => (adding.value = !adding.value)}>
              {adding.value ? "Back to timer" : "+　Manual entry"}
            </button>
          )}
        </form>
      )}
    </div>
  );
});
export function resume(entries: Entry[], entry: Entry, send: Send) {
  const active = entries.find((e) => !e.end);
  return (
    <button
      onClick$={() =>
        active ? send("switch_timer", { ...target(active), ...workFrom(entry) }) : send("start_timer", workFrom(entry))
      }
    >
      {active ? "Switch" : "Resume"}
    </button>
  );
}
export function tick() {
  for (const el of document.querySelectorAll<HTMLElement>("time[data-start]"))
    el.textContent = duration(Math.max(0, now() - Number(el.dataset.start)));
}
