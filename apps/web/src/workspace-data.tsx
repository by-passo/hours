import { component$, useId, useSignal } from "@qwik.dev/core";
import { Invalid, type RestoreInput, type WorkspaceFile } from "../../../packages/contracts/index.ts";
import {
  canRestore,
  checkWorkspaceSize,
  exportWorkspace,
  readWorkspaceFile,
  restoreTarget
} from "../../../packages/import/workspace.ts";
import { FileArrowUp, Icon } from "../../../packages/ui/icon.tsx";
import { count } from "./import-review.ts";
import { ImportButton } from "./import-data.tsx";
import type { Member } from "./settings.tsx";
import "./workspace-data.css";

export type Restore = (input: RestoreInput, operation: string) => Promise<void>;
export type WorkspaceActions = { read$: () => Promise<Member>; restore$: Restore; openImport$: () => void };

export const WorkspaceData = component$(({ w, read$, restore$, openImport$ }: WorkspaceActions & { w: Member }) => {
  const busy = useSignal(false);
  const error = useSignal("");
  const running = w.entries.some((entry) => entry.end === null);
  return (
    <section class="card stack">
      <h2>Workspace data</h2>
      <p>Keep a private copy of your settings, clients, projects, time, invoices, payments and import history.</p>
      <small>
        The JSON file is unencrypted and includes private notes and billing details. It excludes PDFs, your login and
        connected apps. Download imported PDFs separately from Invoices.
      </small>
      <button
        disabled={busy.value || running}
        onClick$={async () => {
          if (busy.value) return;
          busy.value = true;
          error.value = "";
          try {
            // Read again rather than exporting a potentially stale polling result.
            const text = exportWorkspace(await read$());
            const link = document.createElement("a");
            link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
            link.download = "passo-hours.json";
            link.click();
            URL.revokeObjectURL(link.href);
          } catch (e) {
            error.value =
              e instanceof Invalid
                ? e.message
                : "Couldn’t download your workspace. Check your connection and try again.";
          } finally {
            busy.value = false;
          }
        }}
      >
        {busy.value ? "Preparing export…" : "Export workspace JSON"}
      </button>
      {running && <small>Stop the timer before exporting.</small>}
      <ImportButton modal open$={openImport$} disabled={busy.value} />
      {error.value && <p role="alert">{error.value}</p>}
      {w.accountEmail && canRestore(w) ? (
        <RestoreWorkspace w={w} restore$={restore$} />
      ) : (
        <small>
          To restore, sign in to an empty account and choose Restore from JSON on the welcome screen. Existing records
          can’t be overwritten.
        </small>
      )}
    </section>
  );
});

function Summary({ file }: { file: WorkspaceFile }) {
  const { profile, issuer, clients, projects, entries, invoices, clockify } = file.workspace;
  const issued = invoices.filter((invoice) => invoice.number).length;
  return (
    <dl class="setup-preview" aria-label="Workspace to restore">
      <div class="row">
        <dt>Workspace</dt>
        <dd>{profile?.name || issuer.name || "My workspace"}</dd>
      </div>
      {file.exportedAt && (
        <div class="row">
          <dt>Exported</dt>
          <dd>{new Date(file.exportedAt).toLocaleString()}</dd>
        </div>
      )}
      <div class="row">
        <dt>Clients / projects</dt>
        <dd>
          {clients.length} / {projects.length}
        </dd>
      </div>
      <div class="row">
        <dt>Time entries</dt>
        <dd>{entries.length}</dd>
      </div>
      <div class="row">
        <dt>Invoices / drafts</dt>
        <dd>
          {issued} / {invoices.length - issued}
        </dd>
      </div>
      <div class="row">
        <dt>Recorded payments</dt>
        <dd>{invoices.reduce((sum, i) => sum + i.receipts.length, 0)}</dd>
      </div>
      {clockify && (
        <div class="row">
          <dt>Clockify history</dt>
          <dd>
            {count(clockify.time.length, "entry", "entries")} · {count(clockify.invoices.length, "invoice")}
          </dd>
        </div>
      )}
    </dl>
  );
}

export const RestoreWorkspace = component$(({ w, restore$ }: { w: Member; restore$: Restore }) => {
  const title = useId();
  const dialog = useSignal<HTMLDialogElement>();
  const busy = useSignal(false);
  const error = useSignal("");
  const pending = useSignal<{ input: RestoreInput; operation: string }>();
  const preview = pending.value;
  return (
    <div class="restore-workspace">
      <button
        type="button"
        aria-haspopup="dialog"
        onClick$={(_, button) => {
          button.focus({ preventScroll: true });
          dialog.value?.showModal();
        }}
      >
        <Icon icon={FileArrowUp} size={16} /> Restore from JSON
      </button>
      <dialog
        class="workspace-dialog"
        ref={dialog}
        aria-labelledby={title}
        closedBy={busy.value ? "none" : "closerequest"}
        onClose$={(_, el) => {
          pending.value = undefined;
          error.value = "";
          el.querySelector("input")!.value = "";
        }}
      >
        <div class="stack">
          <h2 id={title}>Restore workspace</h2>
          <p>
            Restore to <strong>{w.accountEmail}</strong>. This replaces your setup and appearance, not your login.
            You’ll need to reconnect apps and share new portal links.
          </p>
          <label>
            Passo Hours JSON file
            <input
              type="file"
              accept=".json,application/json"
              disabled={busy.value}
              onChange$={async (_, el) => {
                pending.value = undefined;
                error.value = "";
                const file = el.files?.[0];
                if (!file) return;
                busy.value = true;
                try {
                  checkWorkspaceSize(file.size);
                  const input = {
                    file: readWorkspaceFile(await file.text()),
                    target: restoreTarget(w),
                    confirm: true
                  } as const;
                  pending.value = { input, operation: crypto.randomUUID() };
                } catch (e) {
                  error.value = e instanceof Invalid ? e.message : "Couldn’t read this file. Try another export.";
                } finally {
                  busy.value = false;
                }
              }}
            />
          </label>
          {preview ? (
            <>
              <Summary file={preview.input.file} />
              <small>
                Only restore a file you trust. Check balances against your latest records before billing again.
              </small>
            </>
          ) : (
            <small>Up to 8 MB. The file stays in this browser until you confirm.</small>
          )}
          {error.value && <p role="alert">{error.value}</p>}
          <div class="row dialog-actions">
            <button disabled={busy.value} onClick$={() => dialog.value?.close()}>
              Cancel
            </button>
            <button
              class="primary"
              disabled={!preview || busy.value}
              onClick$={async () => {
                if (busy.value || !preview) return;
                busy.value = true;
                error.value = "";
                try {
                  await restore$(preview.input, preview.operation);
                } catch (e) {
                  error.value =
                    e instanceof Error && !(e instanceof TypeError)
                      ? e.message
                      : "Couldn’t confirm the restore. Retry or reload to check your workspace.";
                } finally {
                  busy.value = false;
                }
              }}
            >
              {busy.value && preview ? "Restoring…" : "Restore workspace"}
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
});
