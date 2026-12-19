import { component$, useSignal } from "@qwik.dev/core";
import { invoicePrefix } from "../../../packages/billing/index.ts";
import { tools } from "../../../packages/mcp/index.ts";
import type { Workspace } from "../../../packages/contracts/index.ts";
import { formHandler, theme, type Send } from "../../../packages/ui/common.tsx";

export interface Member extends Workspace {
  grants: { id: string; kind: string; label: string; tools: string[]; last_used: string; expires: string }[];
  activity: { action: string; application: string; created: string }[];
}
export type Grant = (input: unknown) => Promise<string>;

const commonZones = new Set([
  "UTC",
  "America/Sao_Paulo",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Toronto",
  "America/Mexico_City",
  "Europe/London",
  "Europe/Lisbon",
  "Europe/Paris",
  "Europe/Berlin",
  "Africa/Johannesburg",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney"
]);
const otherZones = Intl.supportedValuesOf("timeZone").filter((zone) => !commonZones.has(zone));

const BillingTimeZone = component$(({ zone }: { zone: string }) => {
  function option(id: string) {
    const label = id.split("/").reverse().join(" · ").replaceAll("_", " ");
    return (
      <option key={id} value={id} selected={id === zone}>
        {label}
      </option>
    );
  }
  return (
    <label>
      Billing time zone
      <select name="zone" required>
        {!commonZones.has(zone) && !otherZones.includes(zone) && option(zone)}
        <optgroup label="Common time zones">{Array.from(commonZones, option)}</optgroup>
        <optgroup label="Other time zones">{otherZones.map(option)}</optgroup>
      </select>
    </label>
  );
});

export const IssuerForm = component$(({ issuer, send }: { issuer: Workspace["issuer"]; send: Send }) => {
  const name = useSignal(issuer.name);
  return (
    <form class="stack" preventdefault:submit onSubmit$={formHandler((f) => send("set_issuer", Object.fromEntries(f)))}>
      <label>
        Business name
        <input required name="name" value={name.value} onInput$={(_, el) => (name.value = el.value)} />
      </label>
      <small>
        Invoice prefix:{" "}
        <output aria-label="Invoice prefix">{name.value.trim() ? invoicePrefix(name.value, issuer) : "—"}</output>
      </small>
      <BillingTimeZone zone={issuer.name ? issuer.zone : Intl.DateTimeFormat().resolvedOptions().timeZone} />
      <button class="primary">{issuer.name ? "Save issuer" : "Start fresh"}</button>
    </form>
  );
});
export const Settings = component$(({ w, send, grant }: { w: Member; send: Send; grant: Grant }) => {
  const secret = useSignal("");
  return (
    <div class="stack">
      <div class="grid">
        <section class="card stack">
          <h2>Business</h2>
          <IssuerForm issuer={w.issuer} send={send} />
        </section>
        <section class="card stack">
          <div class="row">
            <h2>Appearance</h2>
            {theme(w.theme.mode, (mode) => send("set_theme", { mode, revision: w.theme.revision }))}
          </div>
          <button
            onClick$={() => {
              const a = document.createElement("a");
              a.href = URL.createObjectURL(new Blob([JSON.stringify(w, null, 2)], { type: "application/json" }));
              a.download = "passo-hours.json";
              a.click();
              URL.revokeObjectURL(a.href);
            }}
          >
            Export workspace JSON
          </button>
        </section>
      </div>
      <section class="card stack">
        <h2>Extension</h2>
        <p>
          Use {location.origin} and the token below to connect for 12 hours. Grants timer and appearance access only.
        </p>
        <button onClick$={async () => (secret.value = await grant({ kind: "extension" }))}>Create pairing token</button>
        <h2>Client portal</h2>
        <p>
          Anyone with the link can view this client’s issued invoices and payment instructions. Creating a new link
          revokes the old one.
        </p>
        {w.clients.map((c) => (
          <button
            key={c.id}
            onClick$={async () => {
              const token = await grant({ kind: "portal", client: c.id });
              secret.value = token ? `${location.origin}/portal#${token}` : "";
            }}
          >
            Create private link · {c.name}
          </button>
        ))}
        {secret.value && (
          <label>
            Copy now and keep private
            <input readOnly value={secret.value} onFocus$={(_, el) => el.select()} />
            <button onClick$={() => (secret.value = "")}>Hide</button>
          </label>
        )}
      </section>
      <section class="card stack">
        <h2>MCP & connected apps</h2>
        <p>{location.origin}/mcp · Enabled writes take effect immediately.</p>
        {!w.grants.length && <p>No connections.</p>}
        {w.grants.map((g) => (
          <div class="row" key={g.id}>
            <div>
              {g.kind} · {w.clients.find((c) => c.id === g.label)?.name ?? g.label}
              <small>{g.tools.join(", ")}</small>
              <small>
                Last used: {g.last_used ?? "Never"} · Expires {g.expires}
              </small>
            </div>
            <button onClick$={() => send("revoke", g.id)}>Revoke</button>
          </div>
        ))}
        <h2>Recent activity</h2>
        {w.activity.map((a, i) => (
          <small key={i}>
            {a.created} · {a.action} · {a.application}
          </small>
        ))}
      </section>
    </div>
  );
});
export function consent(w: Workspace, grant: Grant, clients: Record<string, string>) {
  const p = new URLSearchParams(location.search);
  const client_id = p.get("client_id") ?? "",
    redirect_uri = p.get("redirect_uri") ?? "";
  if (
    !Object.hasOwn(clients, client_id) ||
    clients[client_id] !== redirect_uri ||
    p.get("resource") !== location.origin + "/mcp" ||
    p.get("code_challenge_method") !== "S256" ||
    p.get("response_type") !== "code"
  )
    return <p>Unrecognized OAuth request.</p>;
  const scope = p.get("scope")?.split(" ");
  return (
    <form
      class="card"
      preventdefault:submit
      onSubmit$={formHandler(async (f) => {
        const code = await grant({
          kind: "mcp",
          client_id,
          redirect_uri,
          code_challenge: p.get("code_challenge"),
          tools: f.getAll("tools")
        });
        if (!code) return;
        const url = new URL(redirect_uri);
        url.searchParams.set("code", code);
        if (p.has("state")) url.searchParams.set("state", p.get("state")!);
        location.assign(url);
      })}
    >
      <h2>
        Connect {client_id} to {w.issuer.name}
      </h2>
      <p>
        {location.origin} · Choose tools for one hour. Writes run immediately, including publishing invoices and
        recording receipts. No additional confirmation.
      </p>
      {tools
        .filter((t) => !scope || scope.includes(t))
        .map((t) => (
          <label key={t} class="row">
            {t}
            <input type="checkbox" name="tools" value={t} />
          </label>
        ))}
      <button class="primary">Allow selected tools</button>
      <a href="/">Cancel</a>
    </form>
  );
}
