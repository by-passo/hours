import { z } from "zod";
import type postgres from "postgres";
import {
  deletionBlock,
  empty,
  find,
  Invalid,
  isNewWorkspace,
  requireValid,
  schemas,
  type Client,
  type Command,
  type Currency,
  type Project,
  type Workspace
} from "../../../packages/contracts/index.ts";
import { billing, invoicePrefix } from "../../../packages/billing/index.ts";
import { defaultCycle } from "../../../packages/billing/calendar.ts";
import { standardName } from "../../../packages/billing/rates.ts";
import { checkedZone, track } from "../../../packages/tracking/index.ts";
import { confirmUnbilled, fillImportedTasks, importClockify } from "../../../packages/import/archive.ts";
import { restoreWorkspace } from "../../../packages/import/workspace.ts";
import { digest } from "../../../packages/contracts/digest.ts";
import { formatBillingAddress } from "../../../packages/contracts/address.ts";

export type Row = Record<string, unknown>;
export type Query = (sql: string, args?: postgres.JSONValue[]) => Promise<Row[]>;
export type Database = <T>(fn: (query: Query) => Promise<T>) => Promise<T>;
export async function load(query: Query, owner: string, verifyCreation?: () => Promise<boolean>) {
  if (verifyCreation) {
    const [created] = await query("insert into hours.workspaces values($1,$2) on conflict do nothing returning owner", [
      owner,
      empty()
    ]);
    // An already-authenticated request can be waiting behind account deletion.
    // Roll back a fresh insert if its identity disappeared while it waited.
    if (created) requireValid(await verifyCreation(), "Account unavailable. Sign in again.");
  }
  const [row] = await query("select data from hours.workspaces where owner=$1 for update", [owner]);
  requireValid(row, "Workspace unavailable.");
  const workspace = row.data as Workspace;
  // Earlier imports generated source-branded names containing a private price.
  // Normalize on read as well as on new imports, without changing rate IDs.
  if (workspace.clockify) {
    fillImportedTasks(workspace);
    for (const project of workspace.projects) {
      for (const rate of project.rates) {
        if (/^Clockify · [A-Z]{3} \d+\.\d{2}$/.test(rate.name)) rate.name = standardName(project.rates);
      }
    }
  }
  return workspace;
}

// Auth and the pilot's one private workspace share a Postgres database.
// Hold the same owner lock as other writes and delete in a single transaction.
export async function deleteAccount(query: Query, owner: string, email: string) {
  const workspace = await load(query, owner);
  const reason = deletionBlock(workspace);
  requireValid(!reason, reason);
  await query("delete from hours.grants where owner=$1", [owner]);
  await query("delete from hours.operations where owner=$1", [owner]);
  await query("delete from hours.workspaces where owner=$1", [owner]);
  try {
    const [deleted] = await query("delete from auth.users where id=$1 and email=$2 returning id", [owner, email]);
    requireValid(deleted, "Account changed. Sign in again.");
  } catch (error) {
    if (error instanceof Invalid) throw error;
    // A restricted database role or a dependent Auth record can reject this
    // deletion. Propagate the failure out of the transaction, not the SQL.
    throw new Invalid("This installation couldn’t delete your login. No changes were saved.");
  }
}

function checkClientName(w: Workspace, name: string, current?: Client) {
  if (name === current?.name) return;
  requireValid(
    !w.clients.some((c) => c !== current && c.name.toLowerCase() === name.toLowerCase()),
    "A client with this name already exists. Select that client or choose a different name."
  );
}

function checkProjectName(w: Workspace, client: string | null, name: string, current?: Project) {
  if (name === current?.name) return;
  requireValid(
    !w.projects.some((p) => p !== current && p.client === client && p.name.toLowerCase() === name.toLowerCase()),
    "A project with this name already exists. Select that project or choose a different name."
  );
}

function createClient(w: Workspace, input: Omit<Client, "id" | "revision">) {
  checkClientName(w, input.name);
  const address = input.billingAddress ? formatBillingAddress(input.billingAddress, input.country) : input.address;
  requireValid(address.length <= 500, "The billing address must be 500 characters or fewer.");
  const client = { ...input, address, id: crypto.randomUUID(), revision: 1 };
  w.clients.push(client);
  return client;
}

// Edit setup can rename a client and establish its first currency in one write.
function setClientIdentity(client: Client, name: string, currency?: Currency) {
  const next = currency ?? client.currency;
  requireValid(!client.currency || client.currency === next, "The client already has a different currency.");
  if (client.name === name && client.currency === next) return;
  client.name = name;
  client.currency = next;
  client.revision = (client.revision ?? 0) + 1;
}

function setRateCurrency(w: Workspace, id: string | null, currency?: Currency) {
  requireValid(id, "Personal projects can’t have billing rates.");
  const client = find(w.clients, id);
  requireValid(client.currency || currency, "Choose a currency for the first rate.");
  setClientIdentity(client, client.name, currency);
}

function checkProject(w: Workspace, project: Project, current?: Project) {
  const { client, name, cycle, cycleAnchor, cost, billableByDefault, rates } = project;
  checkProjectName(w, client, name, current);
  requireValid(client || cycle === "off", "Personal projects can’t have a billing cycle.");
  requireValid(cycle !== "fortnightly" || cycleAnchor, "Choose a date for the fortnightly cycle.");
  requireValid(cost === undefined || (client && find(w.clients, client).currency), "A cost needs a client currency.");
  requireValid(!billableByDefault || (client && rates.length), "Billable time needs a client and an hourly rate.");
}

function createProject(w: Workspace, { price, currency, ...fields }: z.infer<typeof schemas.create_project>) {
  if (price) setRateCurrency(w, fields.client, currency);
  else {
    requireValid(!currency, "Only set a currency with a rate.");
    if (fields.client) find(w.clients, fields.client);
  }
  const project: Project = {
    ...fields,
    id: crypto.randomUUID(),
    revision: 1,
    // Weekly means Monday. Default here, not in the schema: older replay digests omit cycle.
    cycle: fields.cycle ?? defaultCycle(!!price),
    billableByDefault: !!price,
    rates: price ? [{ id: crypto.randomUUID(), name: "Standard", price }] : []
  };
  checkProject(w, project);
  w.projects.push(project);
  return project;
}

function setupChanged(w: Workspace) {
  w.setupRevision = (w.setupRevision ?? 0) + 1;
}

function setTheme(w: Workspace, { mode, revision }: Workspace["theme"]) {
  requireValid(w.theme.revision === revision);
  return (w.theme = { mode, revision: revision + 1 });
}

function setDefaultRate(rates: Project["rates"], price: number) {
  // Both timers use the first rate. Move or add a choice; never edit a
  // price referenced by an existing session, draft or running timer.
  const index = rates.findIndex((rate) => rate.price === price);
  if (index === 0) return;
  if (index > 0) {
    rates.unshift(...rates.splice(index, 1));
    return;
  }
  rates.unshift({ id: crypto.randomUUID(), name: standardName(rates), price });
}

type SetupFields = Omit<z.infer<typeof schemas.upsert_setup>, "revision" | "theme">;
function saveSetup(
  w: Workspace,
  { name, zone, client, project, clientId, projectId, currency, price, context, cycle, cycleAnchor }: SetupFields
) {
  requireValid(
    (!cycle && !cycleAnchor) || (client && project && !projectId),
    "Use Edit project to change an existing project’s billing cycle."
  );
  requireValid(!projectId || project, "Enter a project name.");
  requireValid(!clientId || client, "Enter a client name.");
  requireValid(!client || project, "Enter a project name for this client.");
  requireValid(!price || client, "A rate requires a client.");
  requireValid(!!price === !!currency, "Choose both the currency and hourly rate.");
  const target = projectId ? find(w.projects, projectId) : undefined;
  const customer = clientId ? find(w.clients, clientId) : undefined;
  // Never guess identity by name, or move historical work to another client.
  if (target)
    requireValid(
      target.client === (clientId ?? null) && !!client === !!clientId,
      "The client of an existing project can’t be changed."
    );
  w.issuer.zone = checkedZone(zone);
  // Old clients omit context; they must not erase answers saved by newer ones.
  w.profile = {
    ...w.profile,
    name,
    currency: w.profile?.currency ?? currency,
    ...(context !== undefined && { context })
  };
  if (!project) return w.profile;
  if (customer && client) {
    checkClientName(w, client, customer);
    setClientIdentity(customer, client, currency);
  }
  const projectClient =
    customer?.id ?? (client ? createClient(w, { name: client, currency: currency ?? null, address: "" }).id : null);
  if (!target)
    return createProject(w, {
      name: project,
      price,
      currency,
      client: projectClient,
      cycle,
      cycleAnchor,
      color: "#ffd2a7",
      budget: null
    });
  checkProjectName(w, projectClient, project, target);
  target.name = project;
  target.billableByDefault = !!price;
  if (price) setDefaultRate(target.rates, price);
  target.revision = (target.revision ?? 0) + 1;
  return target;
}

function apply(w: Workspace, c: Command, now: number) {
  switch (c.action) {
    case "start_workspace":
      // A stale first visit must never become an edit.
      requireValid(isNewWorkspace(w), "Setup already finished. Refresh to see your workspace.");
      return saveSetup(w, c.input);
    case "upsert_setup": {
      requireValid(
        !isNewWorkspace(w) && (w.setupRevision ?? 0) === c.input.revision,
        "Setup changed. Cancel and reopen Edit setup to review the latest values."
      );
      if (c.input.theme) setTheme(w, c.input.theme);
      const result = saveSetup(w, c.input);
      setupChanged(w);
      return result;
    }
    case "restore_workspace":
      return restoreWorkspace(w, c.input, now);
    case "import_clockify":
      return importClockify(w, c.input, now);
    case "confirm_unbilled":
      return confirmUnbilled(w, c.input);
    case "set_theme":
      return setTheme(w, c.input);
    case "set_billing_address": {
      const { revision, country, billingAddress } = c.input;
      requireValid((w.billingProfile?.revision ?? 0) === revision, "The billing address changed. Reopen it to review.");
      const address = billingAddress ? formatBillingAddress(billingAddress, country) : c.input.address;
      requireValid(address && address.length <= 500, "Enter a billing address of up to 500 characters.");
      w.billingProfile = { revision: revision + 1, address, country, billingAddress };
      return { revision: revision + 1 };
    }
    case "set_issuer": {
      const { name, zone, prefix } = c.input;
      if (zone !== w.issuer.zone) setupChanged(w);
      return (w.issuer = { name, zone: checkedZone(zone), prefix: prefix ?? invoicePrefix(name, w.issuer) });
    }
    case "create_client":
      return createClient(w, c.input);
    case "update_client": {
      const { enableBilling, ...profile } = c.input;
      const current = find(w.clients, profile.id, profile.revision);
      requireValid(
        enableBilling ? !current.currency && profile.currency : current.currency === profile.currency,
        "A client’s currency can’t be changed here."
      );
      checkClientName(w, profile.name, current);
      // Replace the profile so omitting an optional field removes its old value.
      const address = profile.billingAddress
        ? formatBillingAddress(profile.billingAddress, profile.country)
        : profile.address;
      requireValid(address.length <= 500, "The billing address must be 500 characters or fewer.");
      const client = { ...profile, address, revision: profile.revision + 1 };
      w.clients[w.clients.indexOf(current)] = client;
      setupChanged(w);
      return client;
    }
    case "create_project": {
      // Creating a priced project can establish an existing client's currency.
      const project = createProject(w, c.input);
      setupChanged(w);
      return project;
    }
    case "update_project": {
      const current = find(w.projects, c.input.id, c.input.revision);
      const project = {
        client: current.client,
        rates: current.rates,
        billableByDefault: current.billableByDefault,
        ...c.input,
        revision: c.input.revision + 1
      };
      checkProject(w, project, current);
      w.projects[w.projects.indexOf(current)] = project;
      setupChanged(w);
      return project;
    }
    case "add_rate": {
      const { project, currency, ...fields } = c.input;
      const target = find(w.projects, project);
      setRateCurrency(w, target.client, currency);
      requireValid(!target.rates.some((r) => r.name === fields.name), "Choose a unique rate name.");
      const rate = { ...fields, id: crypto.randomUUID() };
      target.rates.push(rate);
      target.revision = (target.revision ?? 0) + 1;
      setupChanged(w);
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
  if (action === "import_clockify") requireValid(application === "web", "Only the workspace owner can import.");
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
  if (action === "restore_workspace") {
    // Even an empty account may already have paired a device or approved
    // an OAuth client. Never expose the imported records to existing grants.
    requireValid(application === "web", "Only a signed-in owner can restore a workspace.");
    const [grant] = await query("select 1 from hours.grants where owner=$1 and expires>now() limit 1", [owner]);
    requireValid(!grant, "Revoke active connections in Profile before restoring.");
  }
  const command = { action, input } as Command;
  const result = apply(w, command, Math.floor(Date.now() / 1000));
  if (command.action === "import_clockify" && command.input.pdfs?.length) {
    // Validate against the resulting archive, including unchanged invoices
    // that predate PDF imports. Never match a file by a printed number.
    const history = w.clockify;
    const ids = new Set(history?.invoices.map((invoice) => invoice.sourceId));
    const pdfs = command.input.pdfs;
    requireValid(history?.account && pdfs.every((file) => ids.has(file.sourceId)), "Unknown historical invoice.");
    await query(
      `insert into hours.clockify_invoice_pdfs (owner, workspace_id, invoice_id, content)
       select $1, $2, "sourceId", decode(data, 'base64')
       from jsonb_to_recordset($3::jsonb -> 'pdfs') as files("sourceId" text, data text)
       on conflict do nothing`,
      [owner, history.account.workspaceId, { pdfs }]
    );
  }
  await query("update hours.workspaces set data=$2 where owner=$1", [owner, w]);
  await query(
    "insert into hours.operations(owner,operation,application,action,digest,result) values($1,$2,$3,$4,$5,$6)",
    [owner, key, application, action, hash, result]
  );
  return result;
}
