import type { Workspace } from "../../../packages/contracts/index.ts";

export type Perspective = { client: string; project: string };
export type PerspectiveChoice = { id: string; label: string; detail?: string; hint?: string };

// Workspace identifiers are UUIDs. This key represents projects without a client.
export const personalClient = "@personal";
export const allPerspective: Perspective = { client: "", project: "" };
const historyKey = (name: string, currency: string) => JSON.stringify([name, currency]);

// The importer matches clients only by an unambiguous name and currency.
// Keep unmatched historical records selectable without inventing a client.
export function clientCatalog(w: Workspace) {
  const clients: PerspectiveChoice[] = w.clients.map(({ id, name, currency }) => ({
    id,
    label: currency ? `${name} · ${currency}` : name
  }));
  const ids = new Map<string, string>();
  for (const client of w.clients) {
    const key = historyKey(client.name, client.currency ?? "");
    ids.set(key, ids.has(key) ? "" : client.id);
  }
  for (const invoice of w.clockify?.invoices ?? []) {
    const key = historyKey(invoice.client, invoice.currency);
    if (!ids.get(key)) {
      clients.push({
        id: key,
        label: `${invoice.client} · ${invoice.currency}${ids.has(key) ? " · Historical" : ""}`,
        hint: "Historical only"
      });
      ids.set(key, key);
    }
  }
  return { clients, historicalClient: (name: string, currency: string) => ids.get(historyKey(name, currency)) };
}

export function clientChoices(w: Workspace) {
  const { clients } = clientCatalog(w);
  if (w.projects.some((project) => !project.client)) clients.push({ id: personalClient, label: "Personal" });
  return clients;
}

export function projectChoices(w: Workspace, client: string): PerspectiveChoice[] {
  return w.projects
    .filter((project) => !client || (client === personalClient ? !project.client : project.client === client))
    .map((project) => ({
      id: project.id,
      label: project.name,
      detail: project.client ? w.clients.find((c) => c.id === project.client)?.name : "Personal"
    }));
}

export function chooseClient(current: Perspective, client: string): Perspective {
  return { client, project: current.client === client ? current.project : "" };
}

export function chooseProject(w: Workspace, current: Perspective, project: string): Perspective {
  if (!project) return { ...current, project: "" };
  const selected = w.projects.find((item) => item.id === project);
  return selected ? { client: selected.client ?? personalClient, project } : current;
}

export function normalizePerspective(w: Workspace, value: Perspective): Perspective {
  if (value.client && !clientChoices(w).some((client) => client.id === value.client)) return allPerspective;
  const project = w.projects.find((item) => item.id === value.project);
  if (!project) return { client: value.client, project: "" };
  const owner = project.client ?? personalClient;
  if (value.client && value.client !== owner) return { client: value.client, project: "" };
  return { client: owner, project: project.id };
}

const storageKey = (account: string) => `hours:perspective:${account}`;
export function readPerspective(account: string, w: Workspace): Perspective {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey(account)) ?? "null");
    if (typeof stored?.client === "string" && typeof stored?.project === "string")
      return normalizePerspective(w, stored);
  } catch {
    // Storage may be unavailable, or contain an older/corrupt value.
  }
  return allPerspective;
}
export function savePerspective(account: string, value: Perspective) {
  try {
    localStorage.setItem(storageKey(account), JSON.stringify(value));
  } catch {
    // The in-memory perspective still works when browser storage is disabled.
  }
}
export function forgetPerspective(account: string) {
  try {
    localStorage.removeItem(storageKey(account));
  } catch {
    // Storage may be disabled.
  }
}
