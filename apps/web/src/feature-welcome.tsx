import { component$ } from "@qwik.dev/core";
import type { Workspace } from "../../../packages/contracts/index.ts";
import { reviewable } from "../../../packages/import/archive.ts";
import type { Send } from "../../../packages/ui/common.tsx";
import { ArrowRight, FileArrowUp, Icon, Plus } from "../../../packages/ui/icon.tsx";
import { invoiceStep } from "./getting-started.tsx";
import { InvoiceSetup } from "./invoice-address.tsx";
import type { Page } from "./workspace-nav.tsx";
import type { PerspectiveProps } from "./perspective-header.tsx";
import { WelcomeArt } from "./welcome-art.tsx";
import "./feature-welcome.css";

export type Feature = "Projects" | "Clients" | "Invoices" | "Reports";
type Welcome = {
  feature: Feature;
  title: string;
  description: string;
  action: "New project" | "New client" | "Open timesheet";
};

// Use the whole workspace. A filter with no matches must keep its controls.
export function welcomeFor(w: Workspace, page: Page): Welcome | undefined {
  if (page === "Projects" && !w.projects.length)
    return {
      feature: page,
      title: "Start your first project",
      description: "Track time on personal or client projects. Add a budget in hours or set a rate for billable work.",
      action: "New project"
    };
  if (page === "Clients" && !w.clients.length)
    return {
      feature: page,
      title: "Add your first client",
      description:
        "Keep each client’s projects and invoices together. Start with a name and add billing details when you’re ready.",
      action: "New client"
    };
  if (page === "Invoices") {
    if (
      w.invoices.length ||
      w.clockify?.invoices.length ||
      w.clockify?.time.some((row) => !row.confirmed && reviewable(row))
    )
      return;
    const step = invoiceStep(w);
    if (step === "draft") return;
    return {
      feature: page,
      title: "Turn billable hours into invoices",
      description: {
        client:
          "Add a client, set an hourly rate on their project, and track your time. You can review each invoice in private before issuing it.",
        project:
          "Create a project for your client and set an hourly rate. Once you log billable time, you can review it here and create a draft.",
        time: "Track billable time or add a past session in Timesheet. Then come back here to review the hours and create a private draft."
      }[step],
      action: step === "client" ? "New client" : step === "project" ? "New project" : "Open timesheet"
    };
  }
  if (page === "Reports" && !w.entries.some((entry) => entry.end !== null && entry.end > entry.start)) {
    const running = w.entries.some((entry) => entry.end === null);
    return {
      feature: page,
      title: "See where your time goes",
      description: running
        ? "Your first timer is running. When you stop it, you’ll see the time you spent on that project in your weekly report."
        : w.projects.length
          ? "Finish a timer or log a past session in Timesheet. Your weekly report will show daily totals and hours by project."
          : "Create a project and track your first session. Here you’ll see daily totals, time by project, and hours you can invoice.",
      action: w.projects.length ? "Open timesheet" : "New project"
    };
  }
}

type Props = PerspectiveProps & {
  welcome: Welcome;
  send: Send;
  navigate$: (page: Page) => void;
  openImport$: () => void;
};

export const FeatureWelcome = component$(
  ({ welcome, w, send, perspective, addProject$, addClient$, navigate$, openImport$ }: Props) => {
    const { feature, title, description, action } = welcome;
    const start = {
      "New project": addProject$,
      "New client": addClient$,
      "Open timesheet": () => navigate$("Timesheet")
    };
    return (
      <section class="feature-welcome" aria-labelledby="welcome-title">
        <WelcomeArt feature={feature} />
        <h1 id="welcome-title">{title}</h1>
        <p>{description}</p>
        <div class="welcome-actions">
          <button class="primary" onClick$={start[action]}>
            <Icon icon={action === "Open timesheet" ? ArrowRight : Plus} /> {action}
          </button>
          <button aria-haspopup="dialog" onClick$={openImport$}>
            <Icon icon={FileArrowUp} size={18} /> Import from Clockify
          </button>
        </div>
        {feature === "Invoices" && <InvoiceSetup w={w} client={perspective.value.client} send={send} />}
      </section>
    );
  }
);
