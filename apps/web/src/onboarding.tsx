import { component$, useConstant, useSignal } from "@qwik.dev/core";
import type { Member } from "./settings.tsx";
import { localDay } from "../../../packages/tracking/index.ts";
import { field, logo, money, now, type Send } from "../../../packages/ui/common.tsx";
import { Appearance } from "../../../packages/ui/appearance.tsx";
import { ArrowLeft, ArrowRight, Icon, ShieldWarning } from "../../../packages/ui/icon.tsx";
import { TimeZonePicker } from "../../../packages/ui/time-zone-picker.tsx";
import { deviceZone, describeZone } from "../../../packages/ui/time-zones.ts";
import { ImportButton, ImportData } from "./import-data.tsx";
import { FirstProject, type FirstProjectData } from "./first-project.tsx";
import { cycleLabels } from "./period-labels.ts";
import { changeStep } from "./setup-motion.ts";
import type { OnboardingContext, SetupGoal } from "../../../packages/contracts/onboarding.ts";
import { AboutQuestions, IntentQuestions, contextLabels } from "./setup-questions.tsx";
import { RestoreWorkspace, type Restore } from "./workspace-data.tsx";
import "./onboarding.css";

type SetupProps = {
  w: Member;
  send: Send;
  startImport: boolean;
  localOwner: boolean;
  editing: boolean;
  error: string;
  close$: () => void;
  restore$: Restore;
  finish$: (goal?: SetupGoal) => void;
  openImports$: () => void;
  openInvoices$: () => void;
};

const steps = ["Workspace", "About", "Goals", "Project", "Review"] as const;
export const Onboarding = component$(
  ({
    w,
    send,
    startImport,
    localOwner,
    editing,
    error,
    close$,
    finish$,
    openImports$,
    openInvoices$,
    restore$
  }: SetupProps) => {
    // Pin the user's starting point, including the revision. A poll while
    // editing must not silently accept another tab's changes.
    const original = useConstant(() => (editing ? w : undefined));
    const mode = useSignal(w.theme.mode);
    const importAfterSave = useSignal(false);
    const importRequested = useSignal(startImport);
    const step = useSignal<(typeof steps)[number]>("Workspace");
    const importing = useSignal(false);
    const initialName = original?.profile?.name ?? original?.issuer.name ?? "";
    const name = useSignal(initialName);
    const zone = useSignal(() => original?.issuer.zone ?? deviceZone());
    const project = useSignal<FirstProjectData>();
    const context = useSignal<OnboardingContext>({ ...original?.profile?.context });
    const busy = useSignal(false);
    const operation = useSignal(() => crypto.randomUUID());
    const current = importing.value ? "Import" : step.value;
    const draft = project.value;
    const previousProject = original?.projects.find((p) => p.id === draft?.projectId);
    const previousClient = original?.clients.find((c) => c.id === draft?.clientId);
    const changedTheme = original && mode.value !== original.theme.mode;
    const labels = contextLabels(context.value);
    const previousLabels = contextLabels(original?.profile?.context ?? {});
    const review = (data?: FirstProjectData) => {
      project.value = data;
      operation.value = crypto.randomUUID();
      changeStep(() => (step.value = "Review"));
    };
    const chooseSource = () => changeStep(() => (importing.value = true));
    const afterQuestions = () => {
      if (importRequested.value || (!editing && context.value.goal === "importing")) chooseSource();
      else changeStep(() => (step.value = "Project"));
    };
    async function saveSetup() {
      if (busy.value) return false;
      busy.value = true;
      const input = { name: name.value, zone: zone.value, ...project.value, context: context.value };
      const saved = original
        ? await send(
            "upsert_setup",
            {
              ...input,
              revision: original.setupRevision ?? 0,
              theme: changedTheme ? { ...original.theme, mode: mode.value } : undefined
            },
            operation.value
          )
        : await send("start_workspace", input, operation.value);
      busy.value = false;
      if (saved && importing.value) history.replaceState(null, "", "/import");
      return saved;
    }
    return (
      <main class="setup">
        <section class="setup-card">
          <header class="row">
            {logo()}
            {editing ? (
              <button class="quiet" disabled={busy.value} onClick$={close$}>
                Cancel
              </button>
            ) : current === "Import" && w.profile ? (
              <button class="quiet" onClick$={close$}>
                Close
              </button>
            ) : startImport || current === "Import" ? (
              <small>{current === "Import" ? "Choose a platform" : "Platform imports"}</small>
            ) : (
              <div
                class="setup-progress"
                role="img"
                aria-label={`Step ${steps.indexOf(current) + 1} of ${steps.length}: ${current}`}
              >
                {steps.map((item, i) => (
                  <span key={item} data-complete={i <= steps.indexOf(current)} />
                ))}
              </div>
            )}
          </header>
          {error && <p role="alert">{error}</p>}
          <div class="setup-body">
            {current !== "Workspace" && current !== "Import" && (
              <div class="row setup-step">
                <button
                  class="quiet"
                  disabled={busy.value}
                  onClick$={() => changeStep(() => (step.value = steps[steps.indexOf(current) - 1]), true)}
                >
                  <Icon icon={ArrowLeft} /> Back
                </button>
                {current === "Project" && (
                  <button class="quiet" onClick$={() => review()}>
                    Skip project
                  </button>
                )}
              </div>
            )}
            <form
              key="workspace"
              hidden={current !== "Workspace"}
              class="workspace-form"
              preventdefault:submit
              onSubmit$={(event, form) => {
                if (busy.value) return;
                name.value = field(new FormData(form), "name").trim();
                // Back may have left a project in review. The direct import
                // path always saves just the workspace, never that draft.
                project.value = undefined;
                importRequested.value = startImport || event.submitter?.getAttribute("value") === "import";
                changeStep(() => (step.value = "About"));
              }}
            >
              <div>
                <h1 tabIndex={-1}>{editing ? "Edit workspace setup" : "Welcome to Passo Hours"}</h1>
                <p>
                  {editing
                    ? "Review your workspace details. You can edit a project next."
                    : startImport
                      ? "Name your workspace before bringing over your history."
                      : "Name your workspace to start fresh or bring your projects and clients with you."}
                </p>
              </div>
              <label>
                Workspace name
                <input
                  name="name"
                  value={initialName}
                  required
                  maxLength={300}
                  pattern={".*\\S.*"}
                  placeholder="Your name or studio"
                  autoComplete="organization"
                />
              </label>
              <TimeZonePicker
                key="workspace-zone"
                label="Time zone"
                zone={zone.value}
                change$={(value) => (zone.value = value)}
              />
              <div class="setup-actions">
                <button class="primary" disabled={busy.value}>
                  {startImport ? "Continue to import" : "Continue"} <Icon icon={ArrowRight} />
                </button>
                {!startImport && !editing && <ImportButton submit disabled={busy.value} />}
              </div>
            </form>
            {current === "Workspace" && !editing && !startImport && w.accountEmail && (
              <RestoreWorkspace key="restore" w={w} restore$={restore$} />
            )}
            {current === "About" && (
              <AboutQuestions context={context} next$={() => changeStep(() => (step.value = "Goals"))} />
            )}
            {current === "Goals" && <IntentQuestions context={context} account={w.accountId} next$={afterQuestions} />}
            {!startImport && (
              <div hidden={current !== "Project"} key="project">
                <FirstProject
                  key="first-project"
                  original={original}
                  today={localDay(now(), zone.value)}
                  review$={review}
                />
              </div>
            )}
            {current === "Review" && (
              <section class="stack setup-review" key="review">
                <div>
                  <h1 tabIndex={-1}>
                    {editing ? "Review changes" : draft ? "Review your setup" : "Bring your history?"}
                  </h1>
                  <p>
                    {editing
                      ? draft
                        ? "Existing time entries keep their prices. Issued invoices won’t change."
                        : "Your clients and projects won’t change."
                      : draft
                        ? "Check the details before creating your project."
                        : "Start with an empty workspace or import your projects and clients."}
                  </p>
                </div>
                <dl class="setup-preview">
                  <ReviewRow label="Workspace" before={initialName} value={name.value} />
                  <ReviewRow
                    label="Time zone"
                    before={original && describeZone(original.issuer.zone).label}
                    value={describeZone(zone.value).label}
                  />
                  {changedTheme && <ReviewRow label="Appearance" before={original.theme.mode} value={mode.value} />}
                  {(
                    [
                      ["teamSize", "Organization size"],
                      ["industry", "Industry"],
                      ["discovery", "How you found us"],
                      ["goal", "Starting goal"]
                    ] as const
                  ).map(([key, label]) =>
                    labels[key] || previousLabels[key] ? (
                      <ReviewRow
                        key={key}
                        label={label}
                        before={previousLabels[key]}
                        value={labels[key] ?? "Not set"}
                      />
                    ) : null
                  )}
                  {draft && (
                    <ReviewRow
                      label={editing && !previousProject ? "New project" : "Project"}
                      before={previousProject?.name}
                      value={draft.project}
                    />
                  )}
                  {draft && (
                    <ReviewRow
                      label={editing && draft.client && !previousClient ? "New client" : "Client"}
                      before={previousClient?.name}
                      value={draft.client ?? "Personal · No client"}
                    />
                  )}
                  {draft?.client && (
                    <ReviewRow
                      label="Billable by default"
                      before={
                        previousProject &&
                        (previousProject.billableByDefault !== false &&
                        previousClient?.currency &&
                        previousProject.rates.length
                          ? `${money(previousProject.rates[0].price, previousClient.currency)} ${previousClient.currency}/h`
                          : "No")
                      }
                      value={
                        draft.price && draft.currency
                          ? `${money(draft.price, draft.currency)} ${draft.currency}/h`
                          : "No"
                      }
                    />
                  )}
                  {draft?.cycle && (
                    <ReviewRow
                      label="Billing cycle"
                      value={[cycleLabels[draft.cycle], draft.cycleAnchor].filter(Boolean).join(" · ")}
                    />
                  )}
                </dl>
                {original && zone.value !== original.issuer.zone && (
                  <small>The new time zone sets the billing dates and numbering month for future invoices.</small>
                )}
                {previousClient && previousClient.name !== draft?.client && (
                  <small>The new client name applies to all their projects.</small>
                )}
                <div class="setup-actions">
                  <button
                    class="primary"
                    disabled={busy.value}
                    onClick$={async () => {
                      if (await saveSetup()) {
                        if (importAfterSave.value) openImports$();
                        else finish$(context.value.goal);
                      }
                    }}
                  >
                    {editing ? "Save changes" : draft ? "Create project" : "Skip for now"} <Icon icon={ArrowRight} />
                  </button>
                  {editing ? (
                    <label class="row">
                      <input
                        type="checkbox"
                        checked={importAfterSave.value}
                        disabled={busy.value}
                        onChange$={(_, el) => (importAfterSave.value = el.checked)}
                      />
                      Open platform imports after saving
                    </label>
                  ) : (
                    <ImportButton disabled={busy.value} open$={chooseSource} />
                  )}
                </div>
              </section>
            )}
            {current === "Import" && (
              <ImportData
                key="sources"
                w={w}
                send={send}
                openInvoices$={openInvoices$}
                setup$={saveSetup}
                busy={busy.value}
                back$={() => changeStep(() => (importing.value = false), true)}
              />
            )}
          </div>
        </section>
        <footer class="row">
          {localOwner && (
            <small>
              <Icon icon={ShieldWarning} /> Shared local workspace · use sample data only
            </small>
          )}
          <Appearance
            mode={editing ? mode.value : w.theme.mode}
            change$={(next) => {
              if (editing) {
                if (!busy.value) {
                  mode.value = next;
                  operation.value = crypto.randomUUID();
                }
              } else return send("set_theme", { mode: next, revision: w.theme.revision });
            }}
          />
        </footer>
      </main>
    );
  }
);

function ReviewRow({ label, before, value }: { label: string; before?: string; value: string }) {
  return (
    <div class="row">
      <dt>{label}</dt>
      <dd>
        {before && before !== value && <del>{before}</del>}
        {value}
      </dd>
    </div>
  );
}
