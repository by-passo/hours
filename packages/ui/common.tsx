import type { Entry, Work } from "../contracts/index.ts";
import { duration } from "../tracking/index.ts";
import "./motion.css";

export const now = () => Math.floor(Date.now() / 1000);
export { money } from "./money.ts";
export function ink(color: string) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "black" : "white";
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
export type Send = (action: string, input: unknown, operation?: string) => Promise<boolean>;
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
