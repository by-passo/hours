import type { ImportRow, Workspace } from "../contracts/index.ts";

// Alternate light and deep tones from the Passo peach, clay and brown
// palette so projects next to each other in the timesheet stay distinct.
const tones = [
  "#ffbf8a",
  "#934c37",
  "#f2d597",
  "#694530",
  "#eea59a",
  "#b96a32",
  "#ffd9b8",
  "#874445",
  "#d3ab8c",
  "#452103",
  "#e38e64",
  "#a8755f"
];

export function projectKey(client: string, currency: string, project: string) {
  return JSON.stringify([client, currency, project]);
}

// Plan colors before applying any choices. Include projects known only
// through time entries, and use the same client and currency match as import.
export function projectColors(w: Workspace, rows: ImportRow[]) {
  const clients = new Map(w.clients.map((c) => [c.id, c]));
  const colors = new Map<string, string>();
  const used = new Set<string>();
  for (const project of w.projects) {
    const client = project.client && clients.get(project.client);
    if (client && client.currency) colors.set(projectKey(client.name, client.currency, project.name), project.color);
    used.add(project.color.toLowerCase());
  }
  const available = tones.filter((color) => !used.has(color));
  let index = 0;
  for (const row of rows) {
    if (!("project" in row) || row.unassigned) continue;
    const key = projectKey(row.client, row.currency, row.project);
    if (!colors.has(key)) colors.set(key, available.shift() ?? tones[index++ % tones.length]);
  }
  return colors;
}
