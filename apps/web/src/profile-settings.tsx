import { component$, useSignal } from "@qwik.dev/core";
import { deletionBlock } from "../../../packages/contracts/index.ts";
import { field, formHandler, type Send } from "../../../packages/ui/common.tsx";
import { Appearance } from "../../../packages/ui/appearance.tsx";
import { Icon, Plug, Trash, User } from "../../../packages/ui/icon.tsx";
import { AnalyticsPreference } from "./analytics-preference.tsx";
import type { Member } from "./settings.tsx";
import "./profile-settings.css";

export type ProfileProps = {
  w: Member;
  send: Send;
  editSetup$: () => void;
  delete$: (email: string, confirmation: string) => Promise<void>;
};

export const ProfileSettings = component$(({ w, send, editSetup$, delete$ }: ProfileProps) => {
  const confirming = useSignal(false);
  const pending = useSignal(false);
  const failure = useSignal("");
  const blocked = deletionBlock(w);
  const email = w.accountEmail;
  const devices = w.grants.filter((g) => g.kind !== "portal");
  return (
    <div class="stack profile-settings">
      <section class="card stack">
        <div class="row">
          <div>
            <h2>
              <Icon icon={User} size={20} /> Your profile
            </h2>
            <p>{email || "Shared local workspace"}</p>
          </div>
          <Appearance mode={w.theme.mode} change$={(mode) => send("set_theme", { mode, revision: w.theme.revision })} />
        </div>
        <div class="row profile-setup">
          <div>
            <strong>Workspace setup</strong>
            <p>Update your workspace details, add a project or edit an existing one.</p>
          </div>
          <button onClick$={editSetup$}>Edit setup</button>
        </div>
      </section>
      <section class="card stack">
        <h2>Usage analytics</h2>
        <AnalyticsPreference account={w.accountId} showUnavailable />
      </section>
      <section class="card stack">
        <h2>
          <Icon icon={Plug} size={20} /> MCP & connected apps
        </h2>
        <p>
          Connect assistants at <code>{location.origin}/mcp</code>. Enabled writes take effect immediately.
        </p>
        {!devices.length && <small>No connections.</small>}
        {devices.map((g) => (
          <div class="row" key={g.id}>
            <div>
              <strong>
                {g.kind === "mcp" ? "MCP" : "Browser extension"} · {g.label}
              </strong>
              <small>{g.tools.join(", ")}</small>
              <small>
                Last used: {g.last_used ?? "Never"} · Expires {g.expires}
              </small>
            </div>
            <button onClick$={() => send("revoke", g.id)}>Revoke</button>
          </div>
        ))}
        <details>
          <summary>Recent activity</summary>
          {w.activity.map((a, i) => (
            <small key={i}>
              {new Date(a.created).toLocaleString()} ·{" "}
              {a.action === "import_clockify" ? "Import records" : a.action.replaceAll("_", " ")} · {a.application}
            </small>
          ))}
        </details>
      </section>
      {email && (
        <section class="card stack profile-delete">
          <h2>
            <Icon icon={Trash} size={20} /> Delete account
          </h2>
          {blocked ? (
            <p>{blocked}</p>
          ) : (
            <div class="stack">
              <p>
                Permanently delete your login and workspace, including all projects, clients, time, imports and drafts.
                This revokes connected apps and private links. It can’t be undone.
              </p>
              {!confirming.value ? (
                <button class="danger" onClick$={() => (confirming.value = true)}>
                  Delete account
                </button>
              ) : (
                <form
                  key="confirm"
                  preventdefault:submit
                  onSubmit$={formHandler(async (form) => {
                    if (pending.value) return;
                    failure.value = "";
                    const address = field(form, "email").trim();
                    const confirmation = field(form, "confirmation");
                    if (address !== email || confirmation !== "DELETE") {
                      failure.value = "Enter your signed-in email and type DELETE exactly.";
                      return;
                    }
                    pending.value = true;
                    try {
                      await delete$(address, confirmation);
                    } catch (error) {
                      failure.value = (error as Error).message;
                    } finally {
                      pending.value = false;
                    }
                  })}
                >
                  <small>
                    Export your workspace JSON in Workspace settings first. You can restore the records in an empty
                    account, but not your login or connections.
                  </small>
                  <label>
                    Confirm your email
                    <input type="email" name="email" required autoComplete="off" placeholder={email} />
                  </label>
                  <label>
                    Type DELETE to confirm
                    <input name="confirmation" required autoComplete="off" spellcheck={false} />
                  </label>
                  {failure.value && <p role="alert">{failure.value}</p>}
                  <div class="row">
                    <button
                      type="button"
                      disabled={pending.value}
                      onClick$={() => {
                        confirming.value = false;
                        failure.value = "";
                      }}
                    >
                      Cancel
                    </button>
                    <button class="danger" disabled={pending.value}>
                      {pending.value ? "Deleting…" : "Permanently delete account"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
});
