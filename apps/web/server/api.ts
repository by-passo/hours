import { z } from "zod";
import { Invalid, requireValid, find } from "../../../packages/contracts/index.ts";
import { handleMcp, tools } from "../../../packages/mcp/index.ts";
import { digest, load, execute, type Database, type Query } from "./service.ts";

export interface Config {
  origin: string;
  clients: Record<string, string>;
  user: (token: string) => Promise<string | null>;
}
const extensionTools = ["start_timer", "stop_timer", "switch_timer", "set_theme"];
const grantSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("portal"), client: z.uuid() }),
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
  const permissions = grant.kind === "mcp" ? grant.tools : kind === "extension" ? extensionTools : [];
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
export async function api(req: Request, db: Database, config: Config): Promise<Response> {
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
  if (path === "/api/config") return Response.json({ clients: config.clients });
  if (req.method !== "POST") return new Response(null, { status: 405 });
  if (path === "/mcp" && req.headers.has("origin") && req.headers.get("origin") !== origin)
    return new Response(null, { status: 403 });
  let rpcId: unknown;
  try {
    if (path === "/token") return await exchange(req, db, config);
    const member = path === "/api/member";
    const owner = member ? await config.user(token) : null;
    if (member ? !owner : !token) return unauthorized();
    const body = (await req.json()) as Record<string, unknown>;
    requireValid(body && typeof body === "object", "Invalid request.");
    rpcId = body.id;
    if (owner) {
      return await db(async (q) => {
        const w = await load(q, owner, true);
        if (body.action === "grant") {
          const grant = grantSchema.parse(body.input);
          if (grant.kind === "portal") find(w.clients, grant.client);
          return Response.json(await authorize(q, owner, grant, config));
        }
        if (body.action === "revoke")
          await q("delete from hours.grants where owner=$1 and id=$2", [owner, z.uuid().parse(body.input)]);
        else if (body.action)
          await execute(q, owner, "web", w, z.string().parse(body.action), body.input, body.operation);
        const grants = await q(
          "select id,kind,label,tools,expires,last_used from hours.grants where owner=$1 and expires>now() and challenge is null",
          [owner]
        );
        const activity = await q(
          "select action,application,created from hours.operations where owner=$1 order by created desc limit 20",
          [owner]
        );
        return Response.json({ ...w, grants, activity });
      });
    }
    const kind =
      path === "/api/portal" ? "portal" : path === "/api/extension" ? "extension" : path === "/mcp" ? "mcp" : null;
    if (!kind) return new Response(null, { status: 404 });
    const hash = await digest(token);
    return await db(async (q) => {
      const [row] = await q(
        "select owner from hours.grants where digest=$1 and kind=$2 and audience=$3 and challenge is null",
        [hash, kind, origin]
      );
      if (!row) return unauthorized();
      const owner = String(row.owner);
      const w = await load(q, owner);
      const [grant] = await q(
        "update hours.grants set last_used=now() where digest=$1 and expires>now() returning id,label,tools",
        [hash]
      );
      if (!grant) return unauthorized();
      if (kind === "portal") {
        const invoices = w.invoices
          .filter((i) => i.number && i.client === grant.label)
          .map((i) => ({ ...i, receipts: i.receipts.map(({ date, amount }) => ({ date, amount })) }));
        return Response.json({ issuer: w.issuer.name, client: grant.label, invoices });
      }
      const allowed = grant.tools as string[];
      const run = (name: string, input: unknown, operation: unknown) => {
        requireValid(allowed.includes(name), "Tool not permitted.");
        return execute(q, owner, String(grant.id), w, name, input, operation);
      };
      if (kind === "mcp") return handleMcp(body, w, allowed, run);
      if (body.action) await run(z.string().parse(body.action), body.input, body.operation);
      const recent = w.entries
        .filter((e) => e.end)
        .sort((a, b) => b.start - a.start)
        .slice(0, 20);
      const entries = [...w.entries.filter((e) => !e.end), ...recent].map(
        ({ id, start, end, revision, memo, project, rate, billable }) => ({
          id,
          start,
          end,
          revision,
          memo,
          project,
          rate,
          billable
        })
      );
      return Response.json({
        projects: w.projects.map(({ id, name, color, rates }) => ({
          id,
          name,
          color,
          rates: rates.map(({ id, name }) => ({ id, name }))
        })),
        entries,
        theme: w.theme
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
  const origin = req.headers.get("origin");
  if (origin?.startsWith("chrome-extension://") && new URL(req.url).pathname === "/api/extension") {
    response.headers.set("Access-Control-Allow-Origin", origin);
    response.headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    response.headers.set("Access-Control-Allow-Methods", "POST");
  }
  return response;
}
