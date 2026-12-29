import { component$, useSignal, useTask$ } from "@qwik.dev/core";
import { portalData, progressScope, type PortalData } from "../../../packages/billing/portal.ts";
import { Appearance, type Theme } from "../../../packages/ui/appearance.tsx";
import { now, type Send } from "../../../packages/ui/common.tsx";
import { ArrowLeft, Copy, Icon, Lock } from "../../../packages/ui/icon.tsx";
import { readSnapshot, AccessExpired } from "../../../packages/ui/request.ts";
import type { Grant, Member } from "./settings.tsx";
import { PortalOverview } from "./portal-overview.tsx";
import "./portal.css";

type PreviewProps = { w: Member; client: string; grant: Grant; send: Send; close$: () => void };

export const ClientPortal = component$(({ w, client, grant, send, close$ }: PreviewProps) => {
  const active = w.grants.find((g) => g.kind === "portal" && g.label === client);
  const sharing = useSignal(false);
  const progress = useSignal<boolean>();
  const busy = useSignal(false);
  const link = useSignal("");
  const copied = useSignal("");
  const include = progress.value ?? (active ? active.tools.includes(progressScope) : true);
  const preview = portalData(w, client, now(), include);
  return (
    <div class="portal-preview">
      <div class="row">
        <button class="portal-back" onClick$={close$}>
          <Icon icon={ArrowLeft} /> Back to Clients
        </button>
        <button
          class="primary"
          aria-expanded={sharing.value}
          onClick$={() => {
            sharing.value = !sharing.value;
            progress.value = undefined;
            link.value = "";
          }}
        >
          <Icon icon={Lock} /> {active ? "Manage link" : "Share portal"}
        </button>
      </div>
      {sharing.value && (
        <section class="card portal-share stack">
          <h2>Share with {preview.name}</h2>
          <p>
            Anyone you send or forward this link to can see this client’s issued invoices and payment instructions.
            Links expire after one year.
          </p>
          <label class="row">
            <input
              type="checkbox"
              checked={include}
              disabled={busy.value}
              onChange$={(_, el) => {
                progress.value = el.checked;
                link.value = "";
              }}
            />
            Include project names, weekly hours and work in progress
          </label>
          <small>
            Preview changes below. {active && "The current link won’t change until you replace it. "}Only task text
            included on issued invoices is shared. Costs and drafts stay private.
          </small>
          {link.value && active && (
            <div class="row">
              <label>
                Private portal link
                <input
                  value={link.value}
                  autoComplete="off"
                  spellcheck={false}
                  readOnly
                  onFocus$={(_, el) => el.select()}
                />
              </label>
              <button
                onClick$={async () => {
                  try {
                    await navigator.clipboard.writeText(link.value);
                    copied.value = "Copied";
                  } catch {
                    copied.value = "Select and copy the link";
                  }
                }}
              >
                <Icon icon={Copy} /> {copied.value || "Copy link"}
              </button>
            </div>
          )}
          <div class="row">
            {active && (
              <button
                disabled={busy.value}
                onClick$={async () => {
                  if (!confirm("Revoke access? This link will stop working for everyone who has it.")) return;
                  busy.value = true;
                  if (await send("revoke", active.id)) link.value = "";
                  busy.value = false;
                }}
              >
                Revoke link
              </button>
            )}
            <button
              class="primary"
              disabled={busy.value}
              onClick$={async () => {
                if (active && !confirm("Replace the link? The previous link will stop working immediately.")) return;
                busy.value = true;
                const token = await grant({ kind: "portal", client, progress: include });
                link.value = token ? `${location.origin}/portal#${token}` : "";
                copied.value = "";
                busy.value = false;
              }}
            >
              {active ? "Replace link" : "Create private link"}
            </button>
          </div>
        </section>
      )}
      <div class="portal">
        <header class="row portal-brand">
          <strong>{preview.issuer || "Passo Hours"}</strong>
          <span>
            <Icon icon={Lock} /> Portal preview
          </span>
        </header>
        <PortalOverview data={preview} />
      </div>
    </div>
  );
});

const Visitor = component$(({ data }: { data: PortalData }) => {
  const key = `appearance:${data.client}`;
  const mode = useSignal<Theme>((localStorage.getItem(key) as Theme) || "system");
  return (
    <div class="portal">
      <main>
        <header class="row portal-brand">
          <strong>{data.issuer || "Passo Hours"}</strong>
          <span>
            <Icon icon={Lock} /> Private portal
          </span>
          <Appearance
            mode={mode.value}
            change$={(value) => {
              mode.value = value;
              localStorage.setItem(key, value);
            }}
          />
        </header>
        <PortalOverview data={data} />
        <footer>
          <a href="/privacy" target="_blank" rel="noreferrer">
            Privacy policy
          </a>
        </footer>
      </main>
    </div>
  );
});

export const LivePortal = component$(() => {
  const data = useSignal<PortalData>();
  const message = useSignal("Opening portal…");
  useTask$(({ cleanup }) => {
    const unavailable = "Portal unavailable. Open the latest private link you received.";
    let active: { token: string; loading: boolean; last: string } | undefined;
    const refresh = async () => {
      const visit = active;
      if (!visit || visit.loading) return;
      visit.loading = true;
      try {
        const next = await readSnapshot<PortalData>("/api/portal", visit.token);
        if (visit !== active) return;
        visit.last = new Date().toLocaleTimeString();
        data.value = next;
        message.value = "";
      } catch (e) {
        if (visit !== active) return;
        data.value = undefined;
        if (e instanceof AccessExpired) {
          active = undefined;
          sessionStorage.removeItem("portal");
          message.value = unavailable;
        } else {
          message.value = `Couldn’t refresh. Retrying…${visit.last ? ` Last connected at ${visit.last}.` : ""}`;
        }
      } finally {
        visit.loading = false;
      }
    };
    // A second private link can reuse the same document. Retire the previous
    // visit before its pending refresh can show or erase another client's data.
    const openLink = () => {
      const incoming = location.hash.slice(1);
      if (incoming) {
        history.replaceState(null, "", "/portal");
        sessionStorage.setItem("portal", incoming);
      }
      const token = incoming || sessionStorage.getItem("portal");
      active = token ? { token, loading: false, last: "" } : undefined;
      data.value = undefined;
      message.value = active ? "Opening portal…" : unavailable;
      void refresh();
    };
    openLink();
    const interval = setInterval(refresh, 10000);
    window.addEventListener("hashchange", openLink);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    cleanup(() => {
      active = undefined;
      clearInterval(interval);
      window.removeEventListener("hashchange", openLink);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    });
  });
  return data.value ? (
    <Visitor key={data.value.client} data={data.value} />
  ) : (
    <p class="center" role="status">
      {message.value}
    </p>
  );
});
