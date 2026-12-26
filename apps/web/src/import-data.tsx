import { component$, noSerialize, useConstant, useSignal, useTask$, useVisibleTask$ } from "@qwik.dev/core";
import type { Member } from "./settings.tsx";
import { importCache, type ImportDraft } from "./import-cache.ts";
import type { Send } from "../../../packages/ui/common.tsx";
import { ArrowLeft, ArrowRight, Clock, FileArrowUp, Icon, X } from "../../../packages/ui/icon.tsx";
import { ClockifyImport } from "./clockify.tsx";
import { changeStep } from "./setup-motion.ts";
import "./import-data.css";

// Keep the rollout visible without offering unavailable connections.
const planned = ["Harvest", "Toggl Track", "FreshBooks", "Hubstaff", "Upwork"];

export function ImportButton({
  submit,
  disabled,
  modal,
  open$
}: {
  submit?: boolean;
  disabled?: boolean;
  modal?: boolean;
  open$?: () => void;
}) {
  return (
    <button
      type={submit ? "submit" : "button"}
      class="import-ghost"
      disabled={disabled}
      value="import"
      aria-haspopup={modal ? "dialog" : undefined}
      onClick$={open$}
    >
      <Icon icon={FileArrowUp} size={18} /> Import from another platform
    </button>
  );
}

type Props = {
  w: Member;
  send: Send;
  openInvoices$: () => void;
  setup$?: () => Promise<boolean>;
  back$?: () => void;
  busy?: boolean;
};

type DialogProps = Pick<Props, "w" | "send" | "openInvoices$"> & { close$: () => void; error: string };

// Only initial onboarding owns a full page. Keep the current workspace view
// mounted beneath the dialog so its filters and any unfinished edits survive.
export const ImportDialog = component$(({ w, send, openInvoices$, close$, error }: DialogProps) => {
  const dialog = useSignal<HTMLDialogElement>();
  const saving = useSignal(false);
  useVisibleTask$(
    () => {
      dialog.value?.showModal();
    },
    { strategy: "document-ready" }
  );
  return (
    <dialog
      class="workspace-dialog import-dialog"
      ref={dialog}
      aria-label="Platform imports"
      preventdefault:cancel={saving.value}
      onClose$={(event, el) => {
        if (event.target === el) close$();
      }}
    >
      <header>
        <Icon icon={FileArrowUp} size={18} /> Platform imports
        <button aria-label="Close imports" disabled={saving.value} onClick$={() => dialog.value?.close()}>
          <Icon icon={X} size={18} />
        </button>
      </header>
      <div class="import-dialog-body">
        {error && <p role="alert">{error}</p>}
        <ImportData
          w={w}
          send={async (...args) => {
            saving.value = true;
            try {
              return await send(...args);
            } finally {
              saving.value = false;
            }
          }}
          openInvoices$={openInvoices$}
        />
      </div>
    </dialog>
  );
});

export const ImportData = component$(({ w, send, openInvoices$, setup$, back$, busy }: Props) => {
  const choosing = useSignal(true);
  const opened = useSignal(false);
  const draft = useSignal<ImportDraft>();
  const storageError = useSignal(false);
  const cache = useConstant(() => noSerialize(importCache(w.accountId, () => (storageError.value = true))))!;
  useTask$(async () => {
    const restored = await cache.restore();
    if (restored) {
      draft.value = restored;
      if (!setup$) choosing.value = false;
    }
  });
  async function clockify() {
    if (!opened.value && setup$ && !(await setup$())) return;
    changeStep(() => {
      opened.value = true;
      choosing.value = false;
    });
  }
  return (
    <div class="import-flow">
      {storageError.value && (
        <p role="alert">Your browser couldn’t save this preview. Keep the tab open until you confirm.</p>
      )}
      {choosing.value && (
        <section class={setup$ ? "import-sources" : "import-sources import-card"} key="sources">
          {back$ && !opened.value && (
            <button class="quiet" disabled={busy} onClick$={back$}>
              <Icon icon={ArrowLeft} /> Back
            </button>
          )}
          <div>
            <h1 tabIndex={-1}>Import from another platform</h1>
            <p>Where do you track your time now?</p>
          </div>
          <button class="setup-choice" disabled={busy} onClick$={clockify}>
            <span class="setup-symbol">
              <Icon icon={Clock} size={21} />
            </span>
            <span>
              <strong>Clockify</strong>
              <small>
                {draft.value
                  ? `Resume · ${draft.value.source.source}`
                  : "Clients, projects, time and invoices · API key"}
              </small>
            </span>
            <Icon icon={ArrowRight} />
          </button>
          <div>
            <h2>More platforms</h2>
            <div class="planned-sources">
              {planned.map((name) => (
                <button key={name} disabled>
                  {name}
                  <small>Planned</small>
                </button>
              ))}
            </div>
          </div>
          <small>
            {setup$ && !opened.value
              ? "Choosing Clockify saves your setup. You’ll review your records before importing."
              : "You’ll review your records before importing."}
          </small>
        </section>
      )}
      {!choosing.value && (
        <ClockifyImport
          key={w.accountId}
          cache={cache}
          draft={draft}
          w={w}
          send={send}
          openInvoices$={openInvoices$}
          onboarding={!!setup$}
          back$={() => changeStep(() => (choosing.value = true), true)}
        />
      )}
    </div>
  );
});
