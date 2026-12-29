import { component$, noSerialize, render, useConstant, useSignal, useTask$, useVisibleTask$ } from "@qwik.dev/core";
import { workspaceAuth } from "./workspace-auth.ts";
import { authCallbackPath } from "../../../packages/contracts/auth.ts";
import {
  find,
  isNewWorkspace,
  type Client,
  type Entry,
  type InvoiceDraft,
  type Workspace
} from "../../../packages/contracts/index.ts";
import { extensionPath } from "../../../packages/contracts/extension.ts";
import { field, formHandler, logo, tick } from "../../../packages/ui/common.tsx";
import { WorkspaceNav, destinations, forgetSidebar, initialPage, type Page } from "./workspace-nav.tsx";
import { Appearance, type Theme } from "../../../packages/ui/appearance.tsx";
import { applyTheme } from "../../../packages/ui/theme.ts";
import { setAnalyticsConsent, trackAction } from "./analytics.ts";
import { forgetGettingStarted, WorkspaceNotifications } from "./getting-started.tsx";
import { FeatureWelcome, welcomeFor } from "./feature-welcome.tsx";
import { AccessExpired, readSnapshot, request } from "../../../packages/ui/request.ts";
import { Projects, Tracking } from "./work.tsx";
import { Invoices, type InvoiceScreen } from "./invoices.tsx";
import { InvoiceAddress } from "./invoice-address.tsx";
import { saveInvoiceSplit } from "./invoice-divider.tsx";
import type { InvoiceGuard, SaveDraft } from "./draft-autosave.ts";
import { ClientPortal, LivePortal } from "./portal.tsx";
import { ImportDialog } from "./import-data.tsx";
import { importCache } from "./import-cache.ts";
import { Onboarding } from "./onboarding.tsx";
import { Settings, consent, IssuerForm, type Member } from "./settings.tsx";
import type { Restore } from "./workspace-data.tsx";
import { Clients } from "./clients.tsx";
import { ExtensionApproval, prepareApproval } from "./extension-approval.tsx";
import {
  chooseClient,
  chooseProject,
  forgetPerspective,
  normalizePerspective,
  personalClient,
  readPerspective,
  savePerspective,
  type Perspective
} from "./perspective.ts";

const portal = location.pathname === "/portal";
const googleCallback = location.pathname === authCallbackPath;
if (location.pathname === extensionPath) prepareApproval();
const localOwner = import.meta.env.DEV && import.meta.env.VITE_LOCAL_AUTH !== "1";
const auth = portal || localOwner ? null : workspaceAuth(googleCallback);
const token = async () => (await auth?.getSession())?.data.session?.access_token ?? "";
const inbox = import.meta.env.DEV ? import.meta.env.VITE_MAILPIT_URL : undefined;
const root = document.getElementById("app")!;
const Login = component$(() => {
  const email = useSignal("");
  const code = useSignal<HTMLInputElement>();
  const message = useSignal(googleCallback ? "Google sign-in didn’t finish. Try again or continue with email." : "");
  const mode = useSignal<Theme>((sessionStorage.appearance as Theme) || "system");
  useVisibleTask$(
    ({ track }) => {
      if (track(email)) code.value?.focus();
    },
    { strategy: "document-ready" }
  );
  return (
    <main class="setup">
      <section class="setup-card">
        <header class="row">{logo()}</header>
        <div class="stack">
          <h1>{email.value ? "Check your email" : "Welcome to Passo Hours"}</h1>
          {email.value && (
            <p id="code-hint">
              Enter the six-digit code sent to <strong>{email.value}</strong>.
            </p>
          )}
          {inbox ? (
            <p>
              Local sign-in codes go to{" "}
              <a href={inbox} target="_blank" rel="noreferrer">
                Mailpit
              </a>
              , not your real inbox.
            </p>
          ) : (
            !email.value && (
              <button
                onClick$={async () => {
                  // Keep MCP consent parameters and the extension challenge out of the OAuth redirect.
                  sessionStorage.googleReturn =
                    location.pathname + (location.pathname === "/authorize" ? location.search : "");
                  const { error } = await auth!.signInWithOAuth({
                    provider: "google",
                    options: { redirectTo: location.origin + authCallbackPath }
                  });
                  if (error) message.value = error.message;
                }}
              >
                Continue with Google
              </button>
            )
          )}
          <form
            preventdefault:submit
            onSubmit$={formHandler(async (f) => {
              if (!email.value) {
                const address = field(f, "email");
                const { error } = await auth!.signInWithOtp({
                  email: address,
                  options: { emailRedirectTo: location.origin }
                });
                if (error) message.value = error.message;
                else {
                  message.value = "";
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
                <input
                  key="code"
                  ref={code}
                  name="code"
                  type="text"
                  aria-describedby="code-hint"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern={"\\s*[0-9]{6}\\s*"}
                  required
                />
              </label>
            ) : (
              <label>
                Email
                <input key="email" name="email" type="email" autoComplete="email" required />
              </label>
            )}
            <button class="primary">{email.value ? "Verify" : "Continue with email"}</button>
          </form>
          {message.value && <p role="status">{message.value}</p>}
        </div>
      </section>
      <footer class="row">
        <a href="/privacy" target="_blank" rel="noreferrer">
          Privacy policy
        </a>
        <Appearance
          mode={mode.value}
          change$={(m) => {
            sessionStorage.appearance = m;
            mode.value = m;
          }}
        />
      </footer>
    </main>
  );
});

type AppConfig = { clients: Record<string, string>; country?: string };
const App = component$(({ initial, clients, country }: AppConfig & { initial: Member }) => {
  const connecting = location.pathname === extensionPath;
  const state = useSignal(initial);
  const invoiceGuard = useConstant(() => noSerialize<InvoiceGuard>({}))!;
  const invoiceScreen = useSignal<InvoiceScreen>({ view: "list" });
  const invoiceAddress = useSignal<{ client?: Client }>();
  const perspective = useSignal<Perspective>(() => readPerspective(initial.accountId, initial));
  const setup = useSignal<"start" | "edit" | undefined>(
    isNewWorkspace(initial) && location.pathname !== "/authorize" && !connecting ? "start" : undefined
  );
  const page = useSignal(initialPage(initial));
  const importing = useSignal(location.pathname === "/import" && !setup.value);
  const context = useSignal<{
    project?: string;
    newForClient?: string;
    preview?: string;
    client?: string;
    invoice?: string;
    returnProject?: string;
    newClient?: boolean;
    newProject?: boolean;
    returnAfterCreate?: Page;
    restored?: boolean;
  }>({});
  function changePerspective(value: Perspective) {
    perspective.value = value;
    savePerspective(state.value.accountId, value);
  }
  function navigate(name: Page, detail: typeof context.value = {}) {
    if (name === "Projects" && detail.project)
      changePerspective(chooseProject(state.value, perspective.value, detail.project));
    if (name === "Invoices") {
      if (detail.client) changePerspective(chooseClient(perspective.value, detail.client));
      const id = detail.invoice;
      invoiceScreen.value =
        id && state.value.invoices.some((i) => i.id === id) ? { view: "detail", id } : { view: "list" };
    }
    setup.value = undefined;
    context.value = detail;
    page.value = name;
    error.value = "";
    history.replaceState(null, "", destinations[name].path);
    window.scrollTo(0, 0);
  }
  const error = useSignal("");
  function openImport() {
    importing.value = true;
  }
  function closeImport() {
    importing.value = false;
    if (location.pathname === "/import") history.replaceState(null, "", destinations[page.value].path);
  }
  const w = state.value;
  const forgetImport = () =>
    importCache(w.accountId, () => {
      error.value = "Couldn’t clear local import data. Clear this site’s data in your browser.";
    }).replace();
  const memberRequest = async <T = Member & { savedDraft?: InvoiceDraft["draft"] },>(body: unknown) => {
    const session = (await auth?.getSession())?.data.session;
    if (auth && session?.user.id !== initial.accountId) {
      location.reload();
      throw new Error("Account changed. Sign in again.");
    }
    return request<T>("/api/member", session?.access_token ?? "", body);
  };
  const saveDraft: SaveDraft = async (input, operation) => {
    const { savedDraft, ...data } = await memberRequest({ action: "save_invoice_draft", input, operation });
    if (!savedDraft) throw new Error("Missing draft confirmation.");
    find(data.invoices, savedDraft.id, savedDraft.revision);
    state.value = data;
    if (!input.draft) trackAction(data.accountId, "save_invoice_draft", input, operation);
    return savedDraft;
  };
  const restore: Restore = async (input, operation) => {
    state.value = await memberRequest({ action: "restore_workspace", input, operation });
    navigate("Timesheet", { restored: true });
  };
  const send = async (action?: string, input?: unknown, operation: string = crypto.randomUUID()) => {
    try {
      const current = state.value;
      const response = await memberRequest<Member | (Omit<Member, keyof Workspace> & { changedEntries: Entry[] })>({
        action,
        input,
        operation,
        since: current.storageVersion
      });
      // A poll can finish while a command is in flight. Apply patches only
      // to the version they were based on, never over another tab's edits.
      let data: Member;
      if ("changedEntries" in response) {
        if (current.storageVersion !== state.value.storageVersion) {
          if (!action) return true;
          data = await memberRequest({});
        } else {
          const { changedEntries, ...metadata } = response;
          const changes = new Map(changedEntries.map((entry) => [entry.id, entry]));
          const entries = changes.size
            ? current.entries.map((entry) => {
                const updated = changes.get(entry.id);
                changes.delete(entry.id);
                return updated ?? entry;
              })
            : current.entries;
          data = { ...current, ...metadata, entries: changes.size ? [...changes.values(), ...entries] : entries };
        }
      } else data = response;
      if (action || current === state.value) state.value = data;
      if (action) {
        error.value = "";
        trackAction(current.accountId, action, input, operation);
      }
      if (action === "create_client" && context.value.newClient && context.value.returnAfterCreate) {
        const created = data.clients.find((client) => !current.clients.some((old) => old.id === client.id));
        if (created) changePerspective(chooseClient(perspective.value, created.id));
        navigate(context.value.returnAfterCreate);
      }
      if (action === "create_project") {
        const created = data.projects.find((project) => !current.projects.some((old) => old.id === project.id));
        if (created) changePerspective(chooseProject(data, perspective.value, created.id));
        navigate(context.value.returnAfterCreate ?? "Timesheet");
      }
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
  useTask$(({ cleanup }) => {
    const refresh = () => void send();
    const interval = setInterval(() => {
      if (!document.hidden) void send();
    }, 15000);
    window.addEventListener("focus", refresh);
    cleanup(() => {
      clearInterval(interval);
      window.removeEventListener("focus", refresh);
    });
  });
  useTask$(({ track }) => {
    const workspace = track(state);
    const current = track(perspective);
    const valid = normalizePerspective(workspace, current);
    if (valid.client !== current.client || valid.project !== current.project) changePerspective(valid);
  });
  applyTheme(w.theme.mode);
  const returnAfterCreate = context.value.returnAfterCreate;
  const perspectiveProps = {
    w,
    perspective,
    changePerspective$: changePerspective,
    addClient$: () => navigate("Clients", { newClient: true, returnAfterCreate: page.value }),
    addProject$: () =>
      navigate("Projects", {
        newProject: true,
        newForClient:
          perspective.value.client === personalClient
            ? ""
            : w.clients.some((client) => client.id === perspective.value.client)
              ? perspective.value.client
              : undefined,
        returnAfterCreate: page.value
      })
  };
  const warning = error.value && <p role="alert">{error.value}</p>;
  if (connecting)
    return (
      <div>
        {warning}
        <ExtensionApproval key="connection" w={w} send={send} />
      </div>
    );
  if (setup.value) {
    const editing = setup.value === "edit";
    return (
      <Onboarding
        key="setup"
        w={w}
        send={send}
        error={error.value}
        localOwner={localOwner}
        editing={editing}
        startImport={location.pathname === "/import"}
        restore$={restore}
        close$={() => navigate(editing ? "Profile" : "Timesheet")}
        finish$={(goal) => {
          navigate(
            editing ? "Profile" : goal === "invoicing" ? "Invoices" : goal === "projects" ? "Projects" : "Timesheet"
          );
          if (!editing && goal === "importing") openImport();
        }}
        openImports$={() => {
          navigate("Profile");
          openImport();
        }}
        openInvoices$={() => navigate("Invoices")}
      />
    );
  }
  if (location.pathname === "/authorize")
    return (
      <main class="center">
        <div class="row">
          {logo()}
          <Appearance mode={w.theme.mode} change$={(mode) => send("set_theme", { mode, revision: w.theme.revision })} />
        </div>
        {warning}
        {w.issuer.name ? (
          consent(w, grant, clients)
        ) : (
          <section class="card stack">
            <h1>Set up your issuer</h1>
            <p>Confirm your billing identity before connecting an assistant.</p>
            <IssuerForm w={w} send={send} />
            <a href="/">Cancel</a>
          </section>
        )}
      </main>
    );
  async function leavePage(name: Page) {
    if (!invoiceGuard.leave || (await invoiceGuard.leave())) navigate(name);
  }
  const creating = context.value.newProject || context.value.newForClient || context.value.newClient;
  const insideInvoice = page.value === "Invoices" && invoiceScreen.value.view !== "list";
  const welcome = !creating && !context.value.preview && !insideInvoice && welcomeFor(w, page.value);
  return (
    <div class="shell">
      <WorkspaceNav
        key="workspace"
        w={w}
        send={send}
        page={page.value}
        navigate$={leavePage}
        signOut$={
          auth
            ? async () => {
                if (invoiceGuard.leave && !(await invoiceGuard.leave())) return;
                await forgetImport();
                await auth.signOut();
                location.assign("/");
              }
            : undefined
        }
      />
      <main>
        {!importing.value && warning}
        {welcome ? (
          <FeatureWelcome
            key={welcome.feature}
            welcome={welcome}
            {...perspectiveProps}
            navigate$={leavePage}
            openImport$={openImport}
          />
        ) : page.value === "Settings" || page.value === "Profile" ? (
          <Settings
            key="settings"
            w={w}
            send={send}
            page={page.value}
            navigate$={navigate}
            read$={() => memberRequest({})}
            restore$={restore}
            openImport$={openImport}
            editSetup$={() => {
              error.value = "";
              setup.value = "edit";
              window.scrollTo(0, 0);
            }}
            delete$={async (email, confirmation) => {
              if (!auth) throw new Error("Sign in to delete your account.");
              const result = await request<{ deleted: boolean }>("/api/member", await token(), {
                action: "delete_account",
                input: { email, confirmation }
              });
              if (!result.deleted) throw new Error("Deletion was not confirmed.");
              await forgetImport();
              setAnalyticsConsent(w.accountId, false);
              forgetGettingStarted(w.accountId);
              forgetPerspective(w.accountId);
              forgetSidebar(w.accountId);
              saveInvoiceSplit(w.accountId);
              await auth.signOut({ scope: "local" });
              location.replace("/");
            }}
          />
        ) : page.value === "Clients" && context.value.preview ? (
          <ClientPortal
            key={context.value.preview}
            client={context.value.preview}
            w={w}
            grant={grant}
            send={send}
            close$={() => navigate("Clients")}
          />
        ) : page.value === "Clients" ? (
          <Clients
            key={context.value.newClient ? "new-client" : "clients"}
            w={w}
            country={country}
            send={send}
            project$={(project) => navigate("Projects", { project })}
            newProject$={(newForClient) => navigate("Projects", { newForClient })}
            invoices$={(client) => navigate("Invoices", { client })}
            preview$={(preview) => navigate("Clients", { preview })}
            initialNew={context.value.newClient}
            cancelNew$={context.value.newClient && returnAfterCreate ? () => navigate(returnAfterCreate) : undefined}
          />
        ) : page.value === "Projects" ? (
          <Projects
            key={context.value.newProject ? "new-project" : "projects"}
            {...perspectiveProps}
            country={country}
            send={send}
            initialProjectId={context.value.project}
            newForClientId={context.value.newForClient}
            initialNew={context.value.newProject}
            cancel$={
              returnAfterCreate
                ? () => navigate(returnAfterCreate)
                : context.value.newForClient
                  ? () => navigate("Clients")
                  : undefined
            }
            initialTab={context.value.returnProject ? "invoices" : undefined}
            invoices$={(client, invoice, returnProject) => navigate("Invoices", { client, invoice, returnProject })}
          />
        ) : page.value === "Invoices" ? (
          <Invoices
            key="invoices"
            {...perspectiveProps}
            screen={invoiceScreen}
            send={send}
            saveDraft$={saveDraft}
            invoicePdf$={async (sourceId) =>
              (await memberRequest<{ data: string }>({ action: "download_invoice_pdf", input: sourceId })).data
            }
            icon$={async (host) =>
              (await memberRequest<{ icon?: string }>({ action: "payment_icon", input: host })).icon
            }
            guard={invoiceGuard}
            initialInvoiceId={context.value.invoice}
            returnToProject$={
              context.value.returnProject
                ? () =>
                    navigate("Projects", {
                      project: context.value.returnProject,
                      returnProject: context.value.returnProject
                    })
                : undefined
            }
            openImport$={openImport}
          />
        ) : (
          <Tracking key={page.value} {...perspectiveProps} send={send} reports={page.value === "Reports"} />
        )}
      </main>
      <WorkspaceNotifications
        key={w.profile?.context?.goal ?? "tracking"}
        w={w}
        page={page.value}
        hideGuide={!!welcome || !!creating || !!context.value.preview || insideInvoice}
        invoiceClient={page.value === "Invoices" && !insideInvoice ? perspective.value.client : undefined}
        editAddress$={(client) => (invoiceAddress.value = { client })}
        navigate$={leavePage}
        openImport$={openImport}
        restored={context.value.restored}
        clearRestored$={() => (context.value = { ...context.value, restored: false })}
      />
      {invoiceAddress.value && (
        <InvoiceAddress
          key="setup-address"
          w={w}
          client={invoiceAddress.value.client}
          send={send}
          close$={() => (invoiceAddress.value = undefined)}
        />
      )}
      {importing.value && (
        <ImportDialog
          key="import"
          w={w}
          send={send}
          error={error.value}
          close$={closeImport}
          openInvoices$={() => {
            closeImport();
            void leavePage("Invoices");
          }}
        />
      )}
    </div>
  );
});

async function boot() {
  if (portal) {
    await render(root, <LivePortal />);
    return;
  }
  const session = await token();
  if (googleCallback) {
    // getSession waits for the SDK's code exchange. Remove callback errors as well as successful codes.
    const path = sessionStorage.getItem("googleReturn") ?? "/tracker";
    sessionStorage.removeItem("googleReturn");
    history.replaceState(null, "", /^\/(?![/\\]).+/.test(path) ? path : "/tracker");
  }
  if (!localOwner && !session) {
    await render(root, <Login />);
    return;
  }
  let initial = await readSnapshot<Member>("/api/member", session);
  if (sessionStorage.appearance && isNewWorkspace(initial) && initial.theme.revision === 0) {
    initial = await request<Member>("/api/member", session, {
      action: "set_theme",
      input: { mode: sessionStorage.appearance, revision: 0 },
      operation: crypto.randomUUID()
    });
  }
  sessionStorage.removeItem("appearance");
  const { clients, country } = await request<AppConfig>("/api/config");
  await render(root, <App initial={initial} clients={clients} country={country} />);
  setInterval(tick, 1000);
}
void boot().catch(async (e: Error) => {
  // A session found on the landing page may have been revoked since the owner's last visit.
  if (auth && e instanceof AccessExpired) await render(root, <Login />);
  else root.textContent = e.message;
});
