import { component$, useSignal } from "@qwik.dev/core";
import { invoicePrefix } from "../../../packages/billing/index.ts";
import { tools } from "../../../packages/mcp/index.ts";
import type { Workspace } from "../../../packages/contracts/index.ts";
import { formHandler, type Send } from "../../../packages/ui/common.tsx";
import { ArrowLeft, ArrowRight, Icon } from "../../../packages/ui/icon.tsx";
import { TimeZonePicker } from "../../../packages/ui/time-zone-picker.tsx";
import { SectionHeading, SegmentedTabs } from "../../../packages/ui/primitives.tsx";
import { ProfileSettings, type ProfileProps } from "./profile-settings.tsx";

export interface Member extends Workspace {
  accountId: string;
  accountEmail?: string;
  grants: { id: string; kind: string; label: string; tools: string[]; last_used: string; expires: string }[];
  activity: { action: string; application: string; created: string }[];
}
export type Grant = (input: unknown) => Promise<string>;

type IssuerProps = { w: Workspace; send: Send };
export const IssuerForm = component$(({ w, send, billing }: IssuerProps & { billing?: boolean }) => {
  const { issuer } = w;
  const name = useSignal(issuer.name || w.profile?.name || "");
  const saving = useSignal(false);
  const zone = useSignal(issuer.name || w.profile ? issuer.zone : Intl.DateTimeFormat().resolvedOptions().timeZone);
  return (
    <form
      class="stack"
      preventdefault:submit
      onSubmit$={formHandler(async (f) => {
        if (saving.value) return;
        saving.value = true;
        await send("set_issuer", Object.fromEntries(f));
        saving.value = false;
      })}
    >
      <label>
        Your name or business name
        <input required name="name" maxLength={300} value={name.value} onInput$={(_, el) => (name.value = el.value)} />
      </label>
      <small>
        Invoice prefix:{" "}
        <output aria-label="Invoice prefix">{name.value.trim() ? invoicePrefix(name.value, issuer) : "—"}</output>
      </small>
      <TimeZonePicker key="zone" zone={zone.value} change$={(value) => (zone.value = value)} />
      <button class="primary" disabled={saving.value || !name.value.trim()}>
        {billing ? (
          <>
            Continue to draft <Icon icon={ArrowRight} />
          </>
        ) : (
          "Save issuer"
        )}
      </button>
    </form>
  );
});
export const BillingSetup = component$(({ w, send, onCancel$ }: IssuerProps & { onCancel$: () => void }) => (
  <section class="card stack billing-setup">
    <button class="quiet" onClick$={onCancel$}>
      <Icon icon={ArrowLeft} /> Invoices
    </button>
    <SectionHeading
      level={1}
      title="Who’s issuing the invoice?"
      subtitle="This name appears on your invoices. The billing time zone sets the service dates and numbering month."
    />
    <IssuerForm w={w} send={send} billing />
  </section>
));
type SettingsProps = ProfileProps & {
  page: "Settings" | "Profile";
  navigate$: (page: "Settings" | "Profile") => void;
};
export const Settings = component$(({ w, send, page, navigate$, editSetup$, delete$ }: SettingsProps) => (
  <div class="stack settings">
    <SectionHeading level={1} title="Settings" />
    <SegmentedTabs
      label="Settings sections"
      value={page}
      variant="underline"
      items={[
        { value: "Settings", label: "Workspace" },
        { value: "Profile", label: "Profile" }
      ]}
      onChange$={navigate$}
    />
    {page === "Profile" ? (
      <ProfileSettings key="profile" w={w} send={send} editSetup$={editSetup$} delete$={delete$} />
    ) : (
      <WorkspaceSettings key="workspace" w={w} send={send} />
    )}
  </div>
));
const WorkspaceSettings = component$(({ w, send }: { w: Member; send: Send }) => {
  return (
    <div class="stack">
      <div class="grid">
        <section class="card stack">
          <h2>Business</h2>
          <IssuerForm key="issuer" w={w} send={send} />
        </section>
        <section class="card stack">
          <h2>Workspace data</h2>
          <p>
            This private JSON copy is not a restorable backup and does not include original documents. Keep it somewhere
            safe and maintain a separate, verified database backup.
          </p>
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
          Open Passo Hours in your browser toolbar and choose <strong>Connect to Passo Hours</strong>. Approve the
          connection here, then return to the side panel. Manage connected devices in Profile.
        </p>
        <small>Using another server? Enter {location.origin} in the side panel.</small>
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
