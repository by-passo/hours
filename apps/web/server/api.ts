import { z } from "zod";
import {
  deleteAccountInput,
  Invalid,
  requireValid,
  savedDraftTarget,
  type Entry
} from "../../../packages/contracts/index.ts";
import { progressScope } from "../../../packages/billing/portal.ts";
import { weekStart } from "../../../packages/billing/calendar.ts";
import { challengePattern } from "../../../packages/contracts/extension.ts";
import { digest } from "../../../packages/contracts/digest.ts";
import { handleMcp, tools } from "../../../packages/mcp/index.ts";
import { paymentIcon } from "./payment-icon.ts";
import { readPortal } from "./portal.ts";
import { deleteAccount, execute, type Database, type Query } from "./service.ts";
import { extensionRecords, mcpRecords, openWorkspace, snapshot } from "./records.ts";

export interface Config {
  origin: string;
  clients: Record<string, string>;
  user: (token: string) => Promise<{ id: string; email?: string } | null>;
}
const extensionTools = ["start_timer", "stop_timer", "switch_timer"];
const extensionHistory = "read_history";
const grantSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("portal"), client: z.uuid(), progress: z.boolean().optional() }),
  z.strictObject({ kind: z.literal("extension") }),
  z.strictObject({
    kind: z.literal("mcp"),
    client_id: z.string(),
    redirect_uri: z.string(),
    code_challenge: z.string().regex(/^[\w-]{43}$/),
    tools: z.array(z.enum(tools)).min(1)
  })
]);
const random = () => crypto.randomUUID() + crypto.randomUUID();
async function authorize(q: Query, owner: string, raw: unknown, config: Config) {
  const grant = grantSchema.parse(raw);
  const { kind } = grant;
  const label = grant.kind === "mcp" ? grant.client_id : grant.kind === "portal" ? grant.client : "Passo Hours";
  const permissions =
    grant.kind === "mcp"
      ? grant.tools
      : grant.kind === "extension"
        ? extensionTools
        : grant.progress
          ? [progressScope]
          : [];
  if (grant.kind === "mcp") {
    requireValid(
      Object.hasOwn(config.clients, label) && config.clients[label] === grant.redirect_uri,
      "Unregistered application."
    );
  } else if (kind === "portal") {
    await q("delete from hours.grants where owner=$1 and kind='portal' and label=$2", [owner, label]);
  }
  const token = random();
  await q(
    `insert into hours.grants(owner,kind,audience,label,tools,digest,challenge,redirect,expires)
    values($1,$2,$3,$4,$5,$6,nullif($7,''),nullif($8,''),now()+$9::interval)`,
    [
      owner,
      kind,
      config.origin,
      label,
      permissions,
      await digest(token),
      grant.kind === "mcp" ? grant.code_challenge : "",
      grant.kind === "mcp" ? grant.redirect_uri : "",
      kind === "mcp" ? "2 minutes" : kind === "portal" ? "365 days" : "12 hours"
    ]
  );
  return { token };
}
async function exchange(req: Request, db: Database, config: Config) {
  const form = new URLSearchParams(await req.text());
  const token = random();
  const challenge = await digest(form.get("code_verifier") ?? "");
  const tokenHash = await digest(token);
  const codeHash = await digest(form.get("code") ?? "");
  requireValid(form.get("grant_type") === "authorization_code" && form.get("resource") === config.origin + "/mcp");
  const [grant] = await db((q) =>
    q(
      `update hours.grants set digest=$1,challenge=null,expires=now()+interval '1 hour'
    where kind='mcp' and digest=$2 and challenge=$3 and label=$4 and redirect=$5 and audience=$6 and expires>now() returning tools`,
      [tokenHash, codeHash, challenge, form.get("client_id") ?? "", form.get("redirect_uri") ?? "", config.origin]
    )
  );
  requireValid(grant, "Invalid code.");
  return Response.json({
    access_token: token,
    token_type: "Bearer",
    expires_in: 3600,
    scope: (grant.tools as string[]).join(" ")
  });
}
export async function api(
  req: Request & { cf?: { country?: string | null } },
  db: Database,
  config: Config,
  statement: Query = (text, args) => db((q) => q(text, args))
): Promise<Response> {
  const { pathname: path } = new URL(req.url);
  const { origin } = config;
  const token = req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1] ?? "";
  const unauthorized = () =>
    new Response(null, {
      status: 401,
      headers: { "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` }
    });
  if (path.startsWith("/.well-known/oauth-protected-resource"))
    return Response.json({ resource: origin + "/mcp", authorization_servers: [origin], scopes_supported: tools });
  if (path === "/.well-known/oauth-authorization-server")
    return Response.json({
      issuer: origin,
      authorization_endpoint: origin + "/authorize",
      token_endpoint: origin + "/token",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: tools
    });
  if (path === "/api/config") return Response.json({ clients: config.clients, country: req.cf?.country ?? undefined });
  if (req.method !== "POST") return new Response(null, { status: 405 });
  if (path === "/mcp" && req.headers.has("origin") && req.headers.get("origin") !== origin)
    return new Response(null, { status: 403 });
  let rpcId: unknown;
  try {
    if (path === "/token") return await exchange(req, db, config);
    const member = path === "/api/member";
    const account = member ? await config.user(token) : null;
    if (member ? !account : !token) return unauthorized();
    const body = (await req.json()) as Record<string, unknown>;
    requireValid(body && typeof body === "object", "Invalid request.");
    rpcId = body.id;
    if (account) {
      const { id: owner, email } = account;
      if (body.action === "payment_icon") return Response.json({ icon: await paymentIcon(body.input, fetch) });
      if (body.action === "restore_workspace")
        requireValid(token && email, "Sign in to restore a workspace. Shared local mode is not private.");
      return await db(async (q) => {
        if (body.action === "delete_account") {
          // Shared local mode has neither an authenticated user nor an email.
          requireValid(token && email, "Only signed-in accounts can be deleted.");
          const confirmation = deleteAccountInput.parse(body.input);
          requireValid(confirmation.email === email, "Enter the signed-in email address.");
          await deleteAccount(q, owner, email);
          return Response.json({ deleted: true });
        }
        let version = await openWorkspace(
          q,
          owner,
          !!body.action,
          async () => (await config.user(token))?.id === owner
        );
        if (body.action === "download_invoice_pdf") {
          const id = z.string().min(1).max(128).parse(body.input);
          const [file] = await q(
            `select replace(encode(f.content, 'base64'), chr(10), '') as data from hours.clockify_invoice_pdfs f
             join hours.clockify_archives a on a.workspace_id=f.owner and a.metadata#>>'{account,workspaceId}'=f.workspace_id
             where f.owner=$1 and f.invoice_id=$2 and exists (
               select from hours.clockify_records where workspace_id=$1 and kind='invoices' and source->>'sourceId'=$2
             )`,
            [owner, id]
          );
          requireValid(file, "Invoice PDF unavailable.");
          return Response.json(file, { headers: { "Cache-Control": "private, no-store" } });
        }
        if (body.action === "grant") {
          const grant = grantSchema.parse(body.input);
          if (grant.kind === "portal") {
            const [client] = await q("select id from hours.clients where workspace_id=$1 and id=$2", [
              owner,
              grant.client
            ]);
            requireValid(client);
          }
          return Response.json(await authorize(q, owner, grant, config));
        }
        let savedDraft;
        // A matching snapshot can accept a small patch. Older clients, stale
        // tabs and non-tracking mutations still receive the full contract.
        const current = body.since === version;
        let changedEntries: Entry[] | undefined = current && !body.action ? [] : undefined;
        if (body.action === "approve_extension") {
          const { challenge } = z.strictObject({ challenge: z.string().regex(challengePattern) }).parse(body.input);
          // A web approval alone is not an access token. Only the initiating
          // popup can claim it by presenting the matching device secret.
          const [created] = await q(
            `insert into hours.grants(owner,kind,audience,label,tools,digest,device_digest,expires)
             values($1,'extension',$2,'Passo Hours',$3,$4,$5,now()+interval '5 minutes')
             on conflict (device_digest) do nothing returning id`,
            [owner, origin, [...extensionTools, extensionHistory], await digest(random()), challenge]
          );
          requireValid(created, "Already approved. Reopen the extension to connect.");
        } else if (body.action === "revoke")
          await q("delete from hours.grants where owner=$1 and id=$2", [owner, z.uuid().parse(body.input)]);
        else if (body.action) {
          const action = z.string().parse(body.action);
          const saved = await execute(q, owner, "web", action, body.input, body.operation);
          if (current && [...extensionTools, "add_entry", "edit_entry"].includes(action)) {
            changedEntries = saved.entries ?? [];
            version = saved.version ?? version;
          }
          // On a retry the workspace can be newer than this operation. Acknowledge
          // its exact revision rather than guessing from the first draft in the list.
          if (action === "save_invoice_draft") savedDraft = savedDraftTarget.parse(saved.result);
        }
        const grants = await q(
          "select id,kind,label,tools,expires,last_used from hours.grants where owner=$1 and expires>now() and challenge is null",
          [owner]
        );
        const activity = await q(
          "select action,application,created from hours.operations where owner=$1 order by created desc limit 20",
          [owner]
        );
        const metadata = { grants, activity, accountId: owner, accountEmail: email };
        if (changedEntries) return Response.json({ changedEntries, storageVersion: version, ...metadata });
        const { workspace: w, version: storageVersion } = await snapshot(q, owner);
        const files =
          w.clockify?.account && w.clockify.invoices.length
            ? await q("select invoice_id from hours.clockify_invoice_pdfs where owner=$1 and workspace_id=$2", [
                owner,
                w.clockify.account.workspaceId
              ])
            : [];
        const invoicePdfIds = files.map((file) => file.invoice_id);
        return Response.json({
          ...w,
          invoicePdfIds,
          savedDraft,
          storageVersion,
          ...metadata
        });
      });
    }
    const kind =
      path === "/api/portal" ? "portal" : path === "/api/extension" ? "extension" : path === "/mcp" ? "mcp" : null;
    if (!kind) return new Response(null, { status: 404 });
    const hash = await digest(token);
    if (kind === "portal") {
      const data = await readPortal(statement, hash, origin);
      return data ? Response.json(data, { headers: { "Cache-Control": "no-store" } }) : unauthorized();
    }
    return await db(async (q) => {
      if (kind === "extension" && body.action === "renew_extension") {
        const access = random();
        // Unclaimed approvals expire in five minutes. First use establishes a
        // fixed 30-day connection; renewing its hourly token never extends it.
        const [grant] = await q(
          `update hours.grants set digest=$1, access_expires=now()+interval '1 hour',
             expires=case when access_expires is null then now()+interval '30 days' else expires end,
             last_used=now()
           where device_digest=$2 and kind='extension' and audience=$3 and expires>now() returning id`,
          [await digest(access), hash, origin]
        );
        return grant ? Response.json({ token: access }) : unauthorized();
      }
      if (kind === "extension" && body.action === "disconnect_extension") {
        await q("delete from hours.grants where device_digest=$1 and kind='extension' and audience=$2", [hash, origin]);
        return Response.json({ disconnected: true });
      }
      const [row] = await q(
        "select owner from hours.grants where digest=$1 and kind=$2 and audience=$3 and challenge is null",
        [hash, kind, origin]
      );
      if (!row) return unauthorized();
      const owner = String(row.owner);
      await openWorkspace(q, owner, !!body.action || kind === "mcp");
      const [grant] = await q(
        `update hours.grants set last_used=now() where digest=$1 and owner=$2 and kind=$3 and audience=$4
          and challenge is null and expires>clock_timestamp()
          and (device_digest is null or access_expires>clock_timestamp()) returning id,label,tools`,
        [hash, owner, kind, origin]
      );
      if (!grant) return unauthorized();
      const allowed = grant.tools as string[];
      const run = async (name: string, input: unknown, operation: unknown) => {
        requireValid(allowed.includes(name), "Tool not permitted.");
        return (await execute(q, owner, String(grant.id), name, input, operation)).result;
      };
      if (kind === "mcp") return handleMcp(body, (scope) => mcpRecords(q, owner, scope), allowed, run);
      const at = Math.floor(Date.now() / 1000);
      const history =
        body.history === undefined
          ? undefined
          : z
              .strictObject({
                from: z.int().min(0).max(253402300799),
                until: z.int().min(0).max(253402300799)
              })
              .parse(body.history);
      if (history)
        requireValid(
          history.until > history.from &&
            history.until - history.from <= 8 * 86_400 &&
            history.until <= at + 2 * 86_400,
          "Choose a valid history range of up to eight days."
        );
      const canReadEarlier = allowed.includes(extensionHistory);
      if (history && !canReadEarlier)
        requireValid(history.from >= at - 8 * 86_400, "Reconnect the extension to browse earlier history.");
      let monday: number | undefined;
      if (body.zone !== undefined) {
        const zone = z.string().min(1).max(100).parse(body.zone);
        try {
          if (history) new Intl.DateTimeFormat("en", { timeZone: zone });
          else monday = weekStart(at, zone);
        } catch {
          throw new Invalid("Choose a valid device time zone.");
        }
      }
      if (body.action) {
        const action = z.string().parse(body.action);
        requireValid(extensionTools.includes(action), "Tool not permitted.");
        await run(action, body.input, body.operation);
      }
      // Older popups retain their original recent-session response. New
      // popups request bounded date windows, including crossing sessions.
      const { w, hasEarlier } = await extensionRecords(q, owner, history, monday);
      const stopped = w.entries.filter((e) => e.end !== null);
      const entries = [
        ...w.entries.filter((e) => !e.end),
        ...(!history && monday === undefined ? stopped.slice(0, 20) : stopped)
      ].map(({ id, start, end, revision, memo, project, rate, billable }) => ({
        id,
        start,
        end,
        revision,
        memo,
        project,
        rate,
        billable
      }));
      const clients = new Map(w.clients.map((c) => [c.id, c.name]));
      return Response.json({
        workspace: w.profile?.name || w.issuer.name || "My workspace",
        projects: w.projects.map(({ id, name, color, rates, billableByDefault, client }) => ({
          id,
          name,
          color,
          clientName: client ? clients.get(client) : undefined,
          billableByDefault,
          rates: rates.map(({ id, name }) => ({ id, name }))
        })),
        entries,
        ...(history && {
          history: {
            ...history,
            hasEarlier: canReadEarlier && hasEarlier,
            canReadEarlier
          }
        })
      });
    });
  } catch (e) {
    if (!(e instanceof Invalid || e instanceof z.ZodError || e instanceof SyntaxError)) throw e;
    const message = e instanceof Invalid ? e.message : "Check the required fields.";
    if (path === "/mcp") return Response.json({ jsonrpc: "2.0", id: rpcId ?? null, error: { code: -32602, message } });
    return Response.json({ error: message }, { status: 400 });
  }
}
export function headers(req: Request, response: Response) {
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  const origin = req.headers.get("origin");
  if (origin?.startsWith("chrome-extension://") && new URL(req.url).pathname === "/api/extension") {
    response.headers.set("Access-Control-Allow-Origin", origin);
    response.headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    response.headers.set("Access-Control-Allow-Methods", "POST");
  }
  return response;
}
