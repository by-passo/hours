import { z } from "zod";
import type postgres from "postgres";
import { empty, find, requireValid, schemas, type Command, type Workspace } from "../../../packages/contracts/index.ts";
import { billing, invoicePrefix } from "../../../packages/billing/index.ts";
import { track } from "../../../packages/tracking/index.ts";

export type Row = Record<string, unknown>;
export type Query = (sql: string, args?: postgres.JSONValue[]) => Promise<Row[]>;
export type Database = <T>(fn: (query: Query) => Promise<T>) => Promise<T>;
export async function digest(text: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
export async function load(query: Query, owner: string, create = false) {
  if (create) await query("insert into hours.workspaces values($1,$2) on conflict do nothing", [owner, empty()]);
  const [row] = await query("select data from hours.workspaces where owner=$1 for update", [owner]);
  requireValid(row, "Workspace unavailable.");
  return row.data as Workspace;
}
function apply(w: Workspace, c: Command, now: number) {
  switch (c.action) {
    case "set_theme":
      requireValid(w.theme.revision === c.input.revision);
      return (w.theme = { mode: c.input.mode, revision: w.theme.revision + 1 });
    case "set_issuer": {
      const { name, zone, prefix } = c.input;
      requireValid(Intl.supportedValuesOf("timeZone").includes(zone) || zone === "UTC", "Unknown timezone.");
      return (w.issuer = { name, zone, prefix: prefix ?? invoicePrefix(name, w.issuer) });
    }
    case "create_client": {
      const client = { ...c.input, id: crypto.randomUUID() };
      w.clients.push(client);
      return client;
    }
    case "create_project": {
      const { price, ...fields } = c.input;
      find(w.clients, fields.client);
      const project = {
        ...fields,
        id: crypto.randomUUID(),
        rates: [{ id: crypto.randomUUID(), name: "Standard", price }]
      };
      w.projects.push(project);
      return project;
    }
    case "add_rate": {
      const { project, ...fields } = c.input;
      const rates = find(w.projects, project).rates;
      requireValid(!rates.some((r) => r.name === fields.name), "Choose a unique rate name.");
      const rate = { ...fields, id: crypto.randomUUID() };
      rates.push(rate);
      return rate;
    }
    case "save_invoice_draft":
    case "issue_invoice":
    case "discard_draft":
    case "record_payment":
      return billing(w, c, now);
    default:
      return track(w, c, now);
  }
}
export async function execute(
  query: Query,
  owner: string,
  application: string,
  w: Workspace,
  action: string,
  args: unknown,
  operation: unknown
) {
  requireValid(Object.hasOwn(schemas, action), "Unknown action.");
  const input = schemas[action as keyof typeof schemas].parse(args);
  const key = z.uuid().parse(operation);
  const hash = await digest(JSON.stringify([application, action, input]));
  const [prev] = await query("select digest,result from hours.operations where owner=$1 and operation=$2", [
    owner,
    key
  ]);
  if (prev) {
    requireValid(prev.digest === hash, "Operation ID reused.");
    return prev.result;
  }
  const result = apply(w, { action, input } as Command, Math.floor(Date.now() / 1000));
  await query("update hours.workspaces set data=$2 where owner=$1", [owner, w]);
  await query(
    "insert into hours.operations(owner,operation,application,action,digest,result) values($1,$2,$3,$4,$5,$6)",
    [owner, key, application, action, hash, result]
  );
  return result;
}
