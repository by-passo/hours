import { component$, render, useSignal } from "@qwik.dev/core";
import { createClient } from "@supabase/supabase-js";
import { Timer, field, formHandler, logo, theme, tick, type Theme } from "../../../packages/ui/common.tsx";
import { request } from "../../../packages/ui/request.ts";
import { Projects, Tracking } from "./work.tsx";
import { Invoices, Portal, type PortalData } from "./invoices.tsx";
import { Settings, consent, IssuerForm, type Member } from "./settings.tsx";

const portal = location.pathname === "/portal";
const localOwner = import.meta.env.DEV && import.meta.env.VITE_LOCAL_AUTH !== "1";
const auth =
  portal || localOwner
    ? null
    : createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY).auth;
const token = async () => (await auth?.getSession())?.data.session?.access_token ?? "";
const inbox = import.meta.env.DEV ? import.meta.env.VITE_MAILPIT_URL : undefined;
const root = document.getElementById("app")!;
const Login = component$(() => {
  const email = useSignal("");
  const message = useSignal("");
  const mode = useSignal<Theme>((sessionStorage.appearance as Theme) || "system");
  return (
    <main class="center">
      <div class="card stack">
        <div class="row">
          {logo()}
          {theme(mode.value, (m) => {
            sessionStorage.appearance = m;
            mode.value = m;
          })}
        </div>
        <h1>Welcome to Passo Hours</h1>
        {inbox ? (
          <p>
            Local sign-in codes go to{" "}
            <a href={inbox} target="_blank" rel="noreferrer">
              Mailpit
            </a>
            , not your real inbox.
          </p>
        ) : (
          <button
            onClick$={async () => {
              const { error } = await auth!.signInWithOAuth({
                provider: "google",
                options: { redirectTo: location.href }
              });
              if (error) message.value = error.message;
            }}
          >
            Continue with Google
          </button>
        )}
        <form
          preventdefault:submit
          onSubmit$={formHandler(async (f) => {
            if (!email.value) {
              const address = field(f, "email");
              const { error } = await auth!.signInWithOtp({ email: address });
              if (error) message.value = error.message;
              else {
                message.value = `Enter the code sent to ${address}.`;
                email.value = address;
              }
            } else {
              const { error } = await auth!.verifyOtp({
                type: "email",
                email: email.value,
                token: field(f, "code").trim()
              });
              if (error) message.value = error.message;
              else location.reload();
            }
          })}
        >
          {email.value ? (
            <label>
              One-time code
              <input key="code" name="code" autoComplete="one-time-code" inputMode="numeric" required />
            </label>
          ) : (
            <label>
              Email
              <input key="email" name="email" type="email" autoComplete="email" required />
            </label>
          )}
          <button class="primary">{email.value ? "Verify" : "Continue with email"}</button>
        </form>
        <p>{message.value}</p>
      </div>
    </main>
  );
});

const nav = { "Time tracker": "◷", Projects: "▤", Reports: "▥", Invoices: "▧", Settings: "⚙" };
const App = component$(({ initial, clients }: { initial: Member; clients: Record<string, string> }) => {
  const state = useSignal(initial);
  const page = useSignal(initial.projects.length ? "Time tracker" : "Projects");
  const error = useSignal("");
  const w = state.value;
  const send = async (action?: string, input?: unknown) => {
    try {
      const current = state.value;
      const data = await request<Member>("/api/member", await token(), {
        action,
        input,
        operation: crypto.randomUUID()
      });
      if (action || current === state.value) state.value = data;
      if (action) error.value = "";
      if (action === "create_project") page.value = "Time tracker";
      return true;
    } catch (e) {
      error.value = (e as Error).message;
      return false;
    }
  };
  const grant = async (input: unknown) => {
    try {
      const result = await request<{ token: string }>("/api/member", await token(), { action: "grant", input });
      await send();
      return result.token;
    } catch (e) {
      error.value = (e as Error).message;
      return "";
    }
  };
  const ready = useSignal(false);
  if (!ready.value) {
    ready.value = true;
    setInterval(() => {
      if (!document.hidden) void send();
    }, 15000);
    window.addEventListener("focus", () => void send());
  }
  document.documentElement.dataset.theme = w.theme.mode;
  const warning = error.value && <p role="alert">{error.value}</p>;
  if (!w.issuer.name || location.pathname === "/authorize")
    return (
      <main class="center">
        <div class="row">
          {logo()}
          {theme(w.theme.mode, (mode) => send("set_theme", { mode, revision: w.theme.revision }))}
        </div>
        {warning}
        {w.issuer.name ? (
          consent(w, grant, clients)
        ) : (
          <section class="card stack">
            <h1>Welcome to Passo Hours</h1>
            <p>Set up the business that will appear on your invoices.</p>
            <IssuerForm issuer={w.issuer} send={send} />
          </section>
        )}
      </main>
    );
  return (
    <div class="shell">
      <aside>
        {logo()}
        <strong>{w.issuer.name}</strong>
        <Timer data={w} send={send} manual />
        <nav>
          {Object.entries(nav).map(([name, icon]) => (
            <button key={name} aria-pressed={page.value === name} onClick$={() => (page.value = name)}>
              <span aria-hidden="true">{icon}</span>
              {name}
            </button>
          ))}
        </nav>
        {auth ? (
          <button
            onClick$={async () => {
              await auth.signOut();
              location.assign("/");
            }}
          >
            Sign out
          </button>
        ) : (
          <small>Local workspace</small>
        )}
      </aside>
      <main>
        <h1>{page.value}</h1>
        {warning}
        {page.value === "Settings" ? (
          <Settings w={w} send={send} grant={grant} />
        ) : page.value === "Projects" ? (
          <Projects w={w} send={send} />
        ) : page.value === "Invoices" ? (
          <Invoices w={w} send={send} />
        ) : (
          <Tracking key={page.value} w={w} send={send} reports={page.value === "Reports"} />
        )}
      </main>
    </div>
  );
});

async function boot() {
  if (portal) {
    if (location.hash) {
      sessionStorage.portal = location.hash.slice(1);
      history.replaceState(null, "", "/portal");
    }
    const get = () => request<PortalData>("/api/portal", sessionStorage.portal, {});
    const initial = await get();
    const Live = component$(() => {
      const data = useSignal<PortalData | null>(initial);
      const ready = useSignal(false);
      if (!ready.value) {
        ready.value = true;
        setInterval(async () => {
          try {
            data.value = await get();
          } catch {
            data.value = null;
          }
        }, 10000);
      }
      return data.value ? <Portal data={data.value} /> : <p>Portal unavailable.</p>;
    });
    await render(root, <Live />);
    return;
  }
  const session = await token();
  if (!localOwner && !session) {
    await render(root, <Login />);
    return;
  }
  let initial = await request<Member>("/api/member", session, {});
  if (sessionStorage.appearance && !initial.issuer.name && initial.theme.revision === 0) {
    initial = await request<Member>("/api/member", session, {
      action: "set_theme",
      input: { mode: sessionStorage.appearance, revision: 0 },
      operation: crypto.randomUUID()
    });
  }
  sessionStorage.removeItem("appearance");
  const { clients } = await request<{ clients: Record<string, string> }>("/api/config");
  await render(root, <App initial={initial} clients={clients} />);
  setInterval(tick, 1000);
}
void boot().catch((e: Error) => (root.textContent = e.message));
