import { component$, useSignal } from "@qwik.dev/core";
import type { Workspace } from "../../../packages/contracts/index.ts";
import { setupGoals } from "../../../packages/contracts/onboarding.ts";
import { ArrowRight, Icon, X } from "../../../packages/ui/icon.tsx";
import type { Member } from "./settings.tsx";
import "./getting-started.css";

type GuidePage = "Clients" | "Projects" | "Timesheet" | "Invoices" | "Platform imports";
type Guide = { title: string; task: string; page: GuidePage; action: string; completed: number; total: number };

const guideKey = (account: string, goal: string) => `hours:guide-dismissed:${account}:${goal}`;
export function forgetGettingStarted(account: string) {
  try {
    for (const goal of setupGoals) localStorage.removeItem(guideKey(account, goal));
  } catch {
    // Browser storage may already be unavailable or cleared.
  }
}

export function gettingStarted(w: Workspace): Guide | undefined {
  if (!w.profile?.context) return;
  const goal = w.profile.context.goal ?? "tracking";
  const guide = (title: string, task: string, page: GuidePage, action: string, completed: number, total: number) =>
    ({ title, task, page, action, completed, total }) satisfies Guide;
  if (goal === "importing") {
    if (w.clockify?.batches.length) return;
    return guide("Bring your work over", "Choose an import source", "Platform imports", "Open imports", 0, 1);
  }
  if (goal === "invoicing") {
    if (w.invoices.some((invoice) => invoice.number && invoice.issued)) return;
    if (w.invoices.some((invoice) => !invoice.number))
      return guide("Start invoicing", "Review your invoice draft", "Invoices", "Open invoices", 3, 4);
    if (!w.clients.length) return guide("Start invoicing", "Add a client", "Clients", "Open clients", 0, 4);
    const projects = w.projects.filter(
      (project) =>
        project.client &&
        project.rates.length &&
        w.clients.some((client) => client.id === project.client && client.currency)
    );
    if (!projects.length)
      return guide("Start invoicing", "Create a billable project", "Projects", "Open projects", 1, 4);
    const available = w.entries.some(
      (entry) =>
        entry.end !== null &&
        entry.end > entry.start &&
        entry.billable &&
        !entry.invoice &&
        projects.some((project) => project.id === entry.project && project.rates.some((rate) => rate.id === entry.rate))
    );
    if (!available) return guide("Start invoicing", "Track billable time", "Timesheet", "Open timesheet", 2, 4);
    return guide("Start invoicing", "Create an invoice draft", "Invoices", "Open invoices", 3, 4);
  }
  const title = goal === "projects" ? "Understand your projects" : "Start tracking";
  if (!w.projects.length) return guide(title, "Create a project", "Projects", "Open projects", 0, 2);
  if (w.entries.some((entry) => entry.end !== null && entry.end > entry.start)) return;
  if (w.entries.some((entry) => entry.end === null))
    return guide(title, "Stop your first timer", "Timesheet", "Open timesheet", 1, 2);
  return guide(title, "Start tracking time", "Timesheet", "Open timesheet", 1, 2);
}

export const GettingStarted = component$(({ w, navigate$ }: { w: Member; navigate$: (page: GuidePage) => void }) => {
  const guide = gettingStarted(w);
  const key = guideKey(w.accountId, w.profile?.context?.goal ?? "tracking");
  const dismissed = useSignal(() => {
    try {
      return localStorage.getItem(key) === "yes";
    } catch {
      return false;
    }
  });
  if (!guide || dismissed.value) return null;
  return (
    <section class="getting-started card" aria-label="Getting started">
      <div>
        <strong>{guide.title}</strong>
        <p>Next: {guide.task}</p>
        <progress
          value={guide.completed}
          max={guide.total}
          aria-label={`${guide.completed} of ${guide.total} steps complete`}
        />
      </div>
      <div class="getting-started-actions">
        <button onClick$={() => navigate$(guide.page)}>
          {guide.action} <Icon icon={ArrowRight} />
        </button>
        <button
          class="getting-started-dismiss"
          aria-label="Dismiss getting started"
          onClick$={() => {
            dismissed.value = true;
            try {
              localStorage.setItem(key, "yes");
            } catch {
              /* Dismiss for this session. */
            }
          }}
        >
          <Icon icon={X} />
        </button>
      </div>
    </section>
  );
});
