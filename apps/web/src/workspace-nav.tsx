import { component$, useSignal, useVisibleTask$ } from "@qwik.dev/core";
import type { Workspace } from "../../../packages/contracts/index.ts";
import { logo, type Send } from "../../../packages/ui/common.tsx";
import {
  CalendarDots,
  ChartBar,
  FileArrowUp,
  Folder,
  Gear,
  Icon,
  User,
  Receipt,
  Sidebar,
  SignOut,
  TimerIcon,
  Users
} from "../../../packages/ui/icon.tsx";
import { Timer } from "../../../packages/ui/timer.tsx";
import { Tooltip } from "../../../packages/ui/tooltip.tsx";
import "./workspace.css";

export const destinations = {
  Timesheet: { icon: CalendarDots, path: "/tracker" },
  Reports: { icon: ChartBar, path: "/reports" },
  Projects: { icon: Folder, path: "/projects" },
  Clients: { icon: Users, path: "/clients" },
  Invoices: { icon: Receipt, path: "/invoices" },
  Profile: { icon: User, path: "/settings/profile" },
  "Platform imports": { icon: FileArrowUp, path: "/import" },
  Settings: { icon: Gear, path: "/settings" }
};
export type Page = keyof typeof destinations;
export function initialPage(w: Workspace): Page {
  if (location.pathname === "/connections") return "Profile";
  const pages = Object.keys(destinations) as Page[];
  return (
    pages.find((name) => destinations[name].path === location.pathname) ??
    (w.projects.length ? "Timesheet" : "Projects")
  );
}

type NavProps = {
  w: Workspace;
  send: Send;
  page: Page;
  navigate$: (page: Page) => void;
  signOut$?: () => void;
};
export const WorkspaceNav = component$(({ w, send, page, navigate$, signOut$ }: NavProps) => {
  const folded = useSignal(false);
  const sidebar = useSignal<HTMLElement>();
  useVisibleTask$(({ cleanup }) => {
    const element = sidebar.value;
    if (!element) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const overflowing = element.scrollHeight > element.clientHeight + 1;
        element.toggleAttribute("data-overflowing", overflowing);
        element.toggleAttribute(
          "data-more-below",
          overflowing && element.scrollTop + element.clientHeight < element.scrollHeight - 1
        );
      });
    };
    const resize = new ResizeObserver(measure);
    const observe = () => {
      resize.disconnect();
      resize.observe(element);
      for (const child of element.children) {
        resize.observe(child);
        if (child.tagName === "FOOTER") for (const nested of child.children) resize.observe(nested);
      }
      measure();
    };
    const changes = new MutationObserver((records) => {
      if (records.some((record) => record.target === element || (record.target as Element).tagName === "FOOTER"))
        observe();
    });
    changes.observe(element, { childList: true, subtree: true });
    element.addEventListener("scroll", measure, { passive: true });
    observe();
    cleanup(() => {
      cancelAnimationFrame(frame);
      element.removeEventListener("scroll", measure);
      changes.disconnect();
      resize.disconnect();
    });
  });
  const issuer = w.profile?.name || w.issuer.name || "My workspace";
  const ownerLabel = signOut$ ? "Workspace owner" : "Shared local owner · use sample data only";
  const initials = issuer
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
  const toggleLabel = folded.value ? "Expand sidebar" : "Collapse sidebar";
  const link = (name: Page) => (
    <Tooltip
      key={name}
      class="nav-link"
      aria-label={name}
      tip={folded.value || name === "Settings" ? name : undefined}
      aria-current={page === name || (page === "Profile" && name === "Settings") ? "page" : undefined}
      onClick$={() => navigate$(name)}
    >
      <Icon icon={destinations[name].icon} size={19} />
      <span>{name}</span>
    </Tooltip>
  );
  return (
    <aside class="sidebar" ref={sidebar} data-folded={String(folded.value)}>
      <div class="sidebar-heading">
        {logo()}
        <Tooltip
          key="fold"
          class="sidebar-fold"
          tip={toggleLabel}
          aria-expanded={!folded.value}
          onClick$={() => (folded.value = !folded.value)}
        >
          {/* Keep the slot stable: removing the mark on expand breaks projection in Qwik RC6. */}
          <span class="logo" aria-hidden="true">
            <span />
          </span>
          <Icon icon={Sidebar} size={20} />
        </Tooltip>
      </div>
      {w.projects.length ? (
        <Timer key="timer" data={w} send={send} manual />
      ) : (
        <button key="project" class="timer-empty" onClick$={() => navigate$("Projects")}>
          Add a project to start tracking
        </button>
      )}
      {!w.entries.some((e) => !e.end) && (
        <Tooltip
          key="expand"
          class="expand-timer"
          tip="Expand to start tracking"
          onClick$={() => (folded.value = false)}
        >
          <Icon icon={TimerIcon} size={20} />
        </Tooltip>
      )}
      <nav aria-label="Workspace">
        <small>Track</small>
        {link("Timesheet")}
        {link("Reports")}
        <small>Manage</small>
        {link("Projects")}
        {link("Clients")}
        {link("Invoices")}
        {link("Platform imports")}
      </nav>
      <footer>
        <div class="sidebar-settings">{link("Settings")}</div>
        <div class="workspace-owner">
          <Tooltip
            class="profile-link"
            tip="Profile settings"
            aria-description={`${issuer}, ${ownerLabel}`}
            onClick$={() => navigate$("Profile")}
          >
            <span class="avatar" aria-hidden="true">
              {initials}
            </span>
            <span class="profile-label">
              <strong>{issuer}</strong>
              <small>{ownerLabel}</small>
            </span>
          </Tooltip>
          {signOut$ && (
            <Tooltip key="logout" tip="Sign out" onClick$={signOut$}>
              <Icon icon={SignOut} size={18} />
            </Tooltip>
          )}
        </div>
      </footer>
    </aside>
  );
});
