import { component$, useSignal, useTask$ } from "@qwik.dev/core";
import type { Client, Workspace } from "../../../packages/contracts/index.ts";
import { setupGoals } from "../../../packages/contracts/onboarding.ts";
import { ArrowRight, FileArrowUp, Icon } from "../../../packages/ui/icon.tsx";
import type { Member } from "./settings.tsx";
import type { Page } from "./workspace-nav.tsx";
import { invoiceSetup, InvoiceSetupActions, type InvoiceSetup } from "./invoice-address.tsx";
import { NotificationTray } from "./notification-tray.tsx";

type GuidePage = "Clients" | "Projects" | "Timesheet" | "Invoices" | "Import";
type Guide = { title: string; task: string; page: GuidePage; action: string; completed: number; total: number };

const guideKey = (account: string, goal: string) => `hours:guide-dismissed:${account}:${goal}`;
export function forgetGettingStarted(account: string) {
  try {
    for (const goal of setupGoals) localStorage.removeItem(guideKey(account, goal));
  } catch {
    // Browser storage may already be unavailable or cleared.
  }
}

// Both the goal guide and the first invoice screen follow the same prerequisites.
export function invoiceStep(w: Workspace) {
  if (!w.clients.length) return "client";
  const projects = w.projects.filter(
    (project) =>
      project.client &&
      project.rates.length &&
      w.clients.some((client) => client.id === project.client && client.currency)
  );
  if (!projects.length) return "project";
  const available = w.entries.some(
    (entry) =>
      entry.end !== null &&
      entry.end > entry.start &&
      entry.billable &&
      !entry.invoice &&
      projects.some((project) => project.id === entry.project && project.rates.some((rate) => rate.id === entry.rate))
  );
  return available ? "draft" : "time";
}

export function gettingStarted(w: Workspace): Guide | undefined {
  if (!w.profile?.context) return;
  const goal = w.profile.context.goal ?? "tracking";
  const guide = (title: string, task: string, page: GuidePage, action: string, completed: number, total: number) =>
    ({ title, task, page, action, completed, total }) satisfies Guide;
  if (goal === "importing") {
    if (w.clockify?.batches.length) return;
    return guide("Bring your work over", "Choose an import source", "Import", "Import data", 0, 1);
  }
  if (goal === "invoicing") {
    if (w.invoices.some((invoice) => invoice.number && invoice.issued)) return;
    if (w.invoices.some((invoice) => !invoice.number))
      return guide("Start invoicing", "Review your invoice draft", "Invoices", "Open invoices", 3, 4);
    const step = invoiceStep(w);
    if (step === "client") return guide("Start invoicing", "Add a client", "Clients", "Open clients", 0, 4);
    if (step === "project")
      return guide("Start invoicing", "Create a billable project", "Projects", "Open projects", 1, 4);
    if (step === "time") return guide("Start invoicing", "Track billable time", "Timesheet", "Open timesheet", 2, 4);
    return guide("Start invoicing", "Create an invoice draft", "Invoices", "Open invoices", 3, 4);
  }
  const title = goal === "projects" ? "Understand your projects" : "Getting started";
  if (!w.projects.length) return guide(title, "Create a project", "Projects", "Open projects", 0, 2);
  if (w.entries.some((entry) => entry.end !== null && entry.end > entry.start)) return;
  if (w.entries.some((entry) => entry.end === null))
    return guide(title, "Stop your first timer", "Timesheet", "Open timesheet", 1, 2);
  return guide(title, "Start a timer or add time manually", "Timesheet", "Open timesheet", 1, 2);
}

type Props = {
  w: Member;
  page: Page;
  hideGuide: boolean;
  invoiceClient?: string;
  editAddress$: (client?: Client) => void;
  navigate$: (page: Page) => void;
  openImport$: () => void;
  restored?: boolean;
  clearRestored$: () => void;
};

export const WorkspaceNotifications = component$((props: Props) => {
  const key = guideKey(props.w.accountId, props.w.profile?.context?.goal ?? "tracking");
  const dismissed = useSignal(() => {
    try {
      return localStorage.getItem(key) === "yes";
    } catch {
      return false;
    }
  });
  const setupDismissed = useSignal(false);
  // A dismissal lasts for this view and client filter, including across polls.
  useTask$(({ track }) => {
    track(() => props.invoiceClient);
    setupDismissed.value = false;
  });
  // Keep the outgoing content in place for its short exit, including when
  // completing a step in another tab or navigating onto a welcome screen.
  const current = useSignal<Guide | "restored" | InvoiceSetup>();
  const exiting = useSignal(false);
  useTask$(({ track, cleanup }) => {
    const next = track(() => {
      if (props.restored) return "restored";
      const w = props.w;
      if (props.invoiceClient !== undefined) {
        const setup = invoiceSetup(w, props.invoiceClient);
        if (setup) return setupDismissed.value ? undefined : setup;
      }
      if (props.hideGuide || dismissed.value) return;
      if (!w.projects.length && !w.clients.length && !w.invoices.length && !w.clockify) return;
      return gettingStarted(w);
    });
    if (!next && current.value && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      exiting.value = true;
      const timer = window.setTimeout(() => (current.value = undefined), 180);
      cleanup(() => window.clearTimeout(timer));
    } else {
      exiting.value = false;
      current.value = next;
    }
  });
  const notice = current.value;
  if (!notice) return null;
  if (notice === "restored")
    return (
      <NotificationTray
        key="restored"
        label="Notification"
        title="Workspace restored"
        message="Review your records before issuing new invoices."
        timeout={8000}
        exiting={exiting.value}
        dismiss$={props.clearRestored$}
      />
    );
  if ("missing" in notice)
    return (
      <NotificationTray
        key="guidance"
        label="Invoice setup"
        title="Set up invoicing"
        message={notice.message}
        exiting={exiting.value}
        dismiss$={() => (setupDismissed.value = true)}
      >
        <InvoiceSetupActions key="billing" setup={notice} edit$={props.editAddress$} />
      </NotificationTray>
    );
  const guide = notice;
  const page = guide.page;
  const offerImport = !props.w.clockify?.batches.length && !props.w.invoices.length && !props.w.entries.length;
  return (
    <NotificationTray
      key="guidance"
      label="Getting started"
      title={guide.title}
      message={guide.task}
      progress={guide}
      exiting={exiting.value}
      dismiss$={() => {
        dismissed.value = true;
        try {
          localStorage.setItem(key, "yes");
        } catch {
          /* Dismiss for this session. */
        }
      }}
    >
      {(page === "Import" || offerImport) && (
        <button key="import" aria-haspopup="dialog" onClick$={props.openImport$}>
          <Icon icon={FileArrowUp} /> Import data
        </button>
      )}
      {page !== "Import" && page !== props.page && (
        <button key="next" class="primary" onClick$={() => props.navigate$(page)}>
          {guide.action} <Icon icon={ArrowRight} />
        </button>
      )}
    </NotificationTray>
  );
});
