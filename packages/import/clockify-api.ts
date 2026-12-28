import { z } from "zod";
import { clockifyApi as api } from "../contracts/clockify-api.ts";
import { validPdfData } from "../contracts/invoice-pdf.ts";
import { readInvoicePdf, readInvoicePdfs, type StagedPdf } from "./clockify-pdf.ts";
import {
  clockifyRegion,
  clockifyRow,
  Invalid,
  requireValid,
  type ClockifyAccount,
  type ClockifyRegion,
  type ImportRow
} from "../contracts/index.ts";

export const regions = {
  api: "Global",
  euc1: "Germany",
  euw2: "United Kingdom",
  use2: "United States",
  apse2: "Australia"
} satisfies Record<ClockifyRegion, string>;
export type ClockifyArchive = { account: ClockifyAccount; savedIds: string[] };
type PdfMode = "include" | "skip";
type Options = {
  request: typeof fetch;
  signal: AbortSignal;
  region?: ClockifyRegion;
  previousRegion?: ClockifyRegion;
  archive?: ClockifyArchive;
  pdfMode?: PdfMode;
  progress?: (message: string, completed?: number) => void;
  checkpoint?: (source: ClockifySource) => Promise<ClockifyCheckpoint | undefined>;
};
export type ClockifyPage = { data: unknown; more?: boolean };
export type ClockifyCheckpoint = {
  load: (path: string) => Promise<ClockifyPage | undefined>;
  save: (path: string, page: ClockifyPage) => Promise<void>;
};
export type ClockifySource = {
  account: ClockifyAccount;
  source: string;
  user: string;
  pdfMode?: PdfMode;
};
export type ClockifyPreview = ClockifySource & {
  rows: ImportRow[];
  warnings: string[];
  pdfs?: StagedPdf[];
};

function decode<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  requireValid(result.success, "Clockify returned an unexpected record. Nothing was imported.");
  return result.data;
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}

// Only this short-lived reader sees the credential. Never follow a redirect with
// a custom auth header, accept an arbitrary host, or display provider error bodies.
function reader(
  key: string,
  { request, signal, progress }: Options,
  region: ClockifyRegion,
  cache?: ClockifyCheckpoint
) {
  requireValid(clockifyRegion.safeParse(region).success, "Choose a Clockify region.");
  requireValid(/^[!-~]+$/.test(key), "Enter a valid Clockify API key.");
  const base = `https://${region}.clockify.me/api/v1/`;
  let next = 0;
  async function fetchPage(path: string, optionalStatuses: number[] = []) {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      // Leave headroom below the 20 requests/s limit when reading invoice details.
      if (next > Date.now()) await wait(next - Date.now(), signal);
      next = Date.now() + 55;
      const response = await request(base + path, {
        method: "GET",
        headers: { "X-Api-Key": key },
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        cache: "no-store"
      });
      if (optionalStatuses.includes(response.status)) return;
      if (response.status === 429) {
        const seconds = Number(response.headers.get("Retry-After"));
        if (!attempt && seconds > 0 && seconds <= 60) {
          progress?.(`Clockify rate limit reached. Retrying in ${seconds} seconds…`);
          await wait(seconds * 1000, signal);
          continue;
        }
        throw new Invalid(
          "Clockify’s request limit was reached. Try again later. Free workspaces allow 30 requests per hour."
        );
      }
      requireValid(
        response.status !== 401,
        "Clockify didn’t accept that API key. Check the key. If your workspace uses a specific region, choose it under Advanced."
      );
      requireValid(
        response.status !== 403,
        "Your Clockify role or plan doesn’t allow this request. Check your workspace permissions."
      );
      requireValid(response.ok, "Clockify couldn’t complete the request. Try again later.");
      return response;
    }
  }

  async function get(path: string, optional = false) {
    const response = await fetchPage(path, optional ? [403] : []);
    if (!response) return;
    const data: unknown = await response.json().catch(() => {
      throw new Invalid("Clockify returned an invalid response.");
    });
    return { data, headers: response.headers };
  }

  async function pdf(workspace: string, invoice: string) {
    const path = `workspaces/${workspace}/invoices/${invoice}/export?userLocale=en`;
    signal.throwIfAborted();
    const saved = await cache?.load(path);
    if (validPdfData(saved?.data)) return saved.data;
    const response = await fetchPage(path, [403, 404]);
    const data = response && (await readInvoicePdf(response));
    if (data) await cache?.save(path, { data });
    return data;
  }

  async function single<T>(path: string, schema: z.ZodType<T>) {
    const result = await get(path);
    return decode(schema, result?.data);
  }

  async function list<T extends { id: string; workspaceId?: string | null; userId?: string | null }>(
    workspace: string,
    resource: string,
    schema: z.ZodType<T>,
    hydrated = false
  ) {
    const records: T[] = [];
    const seen = new Set<string>();
    const size = 1000;
    for (let page = 1; ; page++) {
      const query = `page=${page}&page-size=${size}${hydrated ? "&hydrated=true" : ""}`;
      const path = `workspaces/${workspace}/${resource}?${query}`;
      signal.throwIfAborted();
      const saved = await cache?.load(path);
      const result = saved ? undefined : await get(path, resource === "invoices" && page === 1);
      if (!saved && !result) return;
      const envelope = result && resource === "invoices" ? decode(api.invoicePage, result.data) : undefined;
      const batch = decode(z.array(schema), saved?.data ?? envelope?.invoices ?? result?.data);
      for (const record of batch) {
        requireValid(
          !record.workspaceId || record.workspaceId === workspace,
          "Clockify returned a different workspace."
        );
        requireValid(
          !record.userId || resource === `user/${record.userId}/time-entries`,
          "Clockify returned time for another user."
        );
        requireValid(!seen.has(record.id), "Clockify repeated a page. Please retry the preview.");
        seen.add(record.id);
        records.push(record);
      }
      const total = envelope?.total ?? Number(result?.headers.get("Total-Count") ?? NaN);
      const last = result?.headers.get("Last-Page");
      const more =
        saved?.more ??
        (Number.isFinite(total) ? records.length < total : last ? last === "false" : batch.length === size);
      requireValid(!more || batch.length, "Clockify returned an incomplete page. Please retry the preview.");
      // Cache only the fields retained by the schema, never raw API bodies or headers.
      if (!saved) await cache?.save(path, { data: batch, more });
      if (!more) return records;
    }
  }
  return { single, list, get, pdf };
}

export async function readClockify(key: string, options: Options): Promise<ClockifyPreview> {
  const initial = options.region ?? options.previousRegion ?? "api";
  const connection = reader(key, options, initial);
  const { progress } = options;
  progress?.("Finding your active workspace…", 0);
  const user = await connection.single("user", api.user);
  progress?.("Checking your workspace…", 5);
  const workspaces = await connection.single("workspaces", api.workspaces);
  const active = user.activeWorkspace
    ? workspaces.find((w) => w.id === user.activeWorkspace)
    : workspaces.length === 1
      ? workspaces[0]
      : undefined;
  requireValid(active, "Choose your active workspace in Clockify, then try again.");
  // Clockify doesn't guarantee a region hint. Never infer data residency from
  // the user's location or probe other servers with a rejected credential.
  const hint = active.dataRegion?.toLowerCase() ?? "";
  const codes = new Map<string, ClockifyRegion>([
    ["eu", "euc1"],
    ["uk", "euw2"],
    ["us", "use2"],
    ["usa", "use2"],
    ["au", "apse2"],
    ["global", "api"]
  ]);
  const region =
    options.region ?? codes.get(hint) ?? clockifyRegion.safeParse(hint || active.subdomain?.name).data ?? initial;
  const workspace = active.id;
  const { archive, pdfMode } = options;
  const source = {
    source: active.name,
    user: user.name,
    account: { workspaceId: workspace, userId: user.id, region },
    pdfMode
  };
  if (archive)
    requireValid(
      archive.account.workspaceId === workspace && archive.account.userId === user.id,
      "Use the original Clockify workspace and user for this import."
    );
  // Always verify the active account again before reusing any completed pages.
  options.signal.throwIfAborted();
  const cache = await options.checkpoint?.(source);
  const { list, get, pdf } = reader(key, options, region, cache);
  const defaultCurrency = active.currencies?.find((c) => c.isDefault)?.code ?? active.hourlyRate?.currency;
  const rows: ImportRow[] = [];
  const warnings: string[] = [];
  function stage(data: Record<string, unknown>) {
    const parsed = clockifyRow.safeParse({ ...data, line: rows.length + 1 });
    if (!parsed.success) {
      const field = parsed.error.issues[0].path[0];
      throw new Invalid(
        field === "currency"
          ? "Missing or unsupported currency. Passo Hours supports USD, BRL, EUR and GBP."
          : `Check ${String(field)} on Clockify record ${rows.length + 1}.`
      );
    }
    rows.push(parsed.data);
  }

  progress?.("Reading clients…", 10);
  const clients = new Map((await list(workspace, "clients", api.client))?.map((c) => [c.id, c]));
  for (const client of clients.values()) {
    stage({
      kind: "clients",
      sourceId: client.id,
      client: client.name,
      archived: client.archived,
      currency: client.currencyCode || defaultCurrency
    });
  }
  progress?.("Reading projects…", 20);
  const projects = new Map((await list(workspace, "projects", api.project, true))?.map((p) => [p.id, p]));
  function assignment(project?: z.infer<typeof api.project>) {
    const id = project?.clientId ?? project?.client?.id;
    const client = id ? clients.get(id) : undefined;
    const name = client?.name || project?.client?.name || project?.clientName;
    return {
      client: name || "No client",
      project: project?.name || "No project",
      unassigned: !project ? "project" : !name ? "client" : undefined,
      currency: project?.hourlyRate?.currency || client?.currencyCode || defaultCurrency
    };
  }
  for (const project of projects.values()) {
    stage({
      kind: "projects",
      sourceId: project.id,
      ...assignment(project),
      archived: project.archived,
      price: project.hourlyRate?.amount
    });
  }

  progress?.("Reading your time…", 35);
  const entries = (await list(workspace, `user/${user.id}/time-entries`, api.time, true)) ?? [];
  progress?.("Matching tasks…", 55);
  const tasks = new Map<string, Map<string, string>>();
  for (const entry of entries) {
    const id = entry.projectId ?? entry.project?.id;
    if (id && entry.taskId && !entry.task && !tasks.has(id)) {
      const names = await list(workspace, `projects/${id}/tasks`, api.task);
      tasks.set(id, new Map(names?.map((t) => [t.id, t.name])));
    }
  }

  progress?.("Checking invoice history…", 65);
  const invoices =
    active.workspaceSettings?.invoicingEnabled === false ? undefined : await list(workspace, "invoices", api.invoice);
  if (!invoices)
    warnings.push("Invoices aren’t available with this workspace or role. Check the selected hours before confirming.");
  const links = new Map<string, string>();
  const numbers = new Map(invoices?.map((i) => [i.id, i.number]));
  let canReadItems = entries.length > 0;
  for (const [index, invoice] of (invoices ?? []).entries()) {
    requireValid(
      invoice.status !== "PAID" || !invoice.balance,
      "Clockify returned a paid invoice with an open balance."
    );
    stage({
      kind: "invoices",
      sourceId: invoice.id,
      client: invoice.clientName,
      number: invoice.number,
      currency: invoice.currency,
      issued: invoice.issuedDate.slice(0, 10),
      total: invoice.amount,
      balance: invoice.balance,
      status: invoice.status
    });
    if (!canReadItems) continue;
    progress?.(
      `Matching time to invoices · ${index + 1} of ${numbers.size}`,
      70 + Math.floor((15 * index) / numbers.size)
    );
    const path = `workspaces/${workspace}/invoices/${invoice.id}`;
    options.signal.throwIfAborted();
    const saved = await cache?.load(path);
    const detail = saved ?? (await get(path, true));
    if (!detail) {
      warnings.push("Clockify didn’t allow access to invoice items. Check billing status before releasing hours.");
      canReadItems = false;
      continue;
    }
    const info = decode(api.invoiceDetail, detail.data);
    requireValid(
      info.id === invoice.id && (!info.workspaceId || info.workspaceId === workspace),
      "Clockify returned a different invoice."
    );
    if (!saved) await cache?.save(path, { data: info });
    for (const item of info.items ?? []) {
      for (const id of item.timeEntryIds ?? []) {
        requireValid(
          !links.has(id) || links.get(id) === invoice.number,
          "Multiple Clockify invoices reference the same hours."
        );
        links.set(id, invoice.number);
      }
    }
  }

  // Fetch optional documents last so a rate limit cannot interrupt the
  // records or the invoice links used to identify previously billed hours.
  const stored = new Set(archive?.savedIds);
  const pdfs =
    pdfMode === "skip"
      ? []
      : await readInvoicePdfs(
          (invoices ?? []).map((invoice) => invoice.id).filter((id) => !stored.has(id)),
          (id) => pdf(workspace, id),
          options.signal,
          warnings,
          progress
        );
  progress?.("Preparing your review…", 98);
  for (const entry of entries) {
    if (!entry.timeInterval.end) {
      warnings.push("A running timer was left in Clockify. Stop it there before importing that entry.");
      continue;
    }
    const start = Math.floor(Date.parse(entry.timeInterval.start) / 1000);
    const end = Math.floor(Date.parse(entry.timeInterval.end) / 1000);
    const id = entry.projectId ?? entry.project?.id;
    const fields = assignment((id && projects.get(id)) || entry.project || undefined);
    const task = entry.task?.name ?? (id && entry.taskId ? tasks.get(id)?.get(entry.taskId) : undefined);
    const invoiceNumber = links.get(entry.id) ?? (entry.invoiceId && (numbers.get(entry.invoiceId) ?? entry.invoiceId));
    // A billable flag, current project rate or absence of a link proves nothing
    // about a historical price or whether someone already billed this entry.
    stage({
      kind: "time",
      sourceId: entry.id,
      ...fields,
      memo: entry.description ?? "",
      person: user.email || user.name,
      task,
      // Only names can supply missing task text. Retain an unresolved ID
      // privately so older imports can still be recognized on retry.
      unresolvedTaskId: !task && entry.taskId ? entry.taskId : undefined,
      start,
      end,
      seconds: end - start,
      price: entry.hourlyRate?.amount,
      currency: entry.hourlyRate?.currency || fields.currency,
      billable: entry.billable,
      invoiceNumber: invoiceNumber ?? undefined,
      billing: invoiceNumber || entry.invoiced ? "billed" : entry.invoiced === false ? "unbilled" : "unknown"
    });
  }
  progress?.("Preview ready", 100);
  return { ...source, rows, warnings, pdfs };
}
