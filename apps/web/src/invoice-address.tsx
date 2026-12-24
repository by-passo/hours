import { component$, useConstant, useSignal, useVisibleTask$ } from "@qwik.dev/core";
import type { Client, Workspace } from "../../../packages/contracts/index.ts";
import { formHandler, type Send } from "../../../packages/ui/common.tsx";
import { Icon, Plus } from "../../../packages/ui/icon.tsx";
import { BillingAddressFields, readAddress } from "./billing-address.tsx";
import { IssuerForm } from "./settings.tsx";
import "./clients.css";

type Props = {
  w: Workspace;
  send: Send;
  client?: Client;
  close$: (address?: string) => void;
};

// Capture the resource revision on opening. A poll must never turn the
// contents of an older form into an edit against the latest revision.
export const InvoiceAddress = component$(({ w, client, send, close$ }: Props) => {
  const original = useConstant(() => ({ client, business: w.billingProfile }));
  const dialog = useSignal<HTMLDialogElement>();
  const busy = useSignal(false);
  const failure = useSignal("");
  const retry = useSignal<{ key: string; operation: string }>();
  const title = client ? `Bill to · ${client.name}` : `Bill from · ${w.issuer.name || w.profile?.name || "Workspace"}`;
  useVisibleTask$(
    () => {
      dialog.value?.showModal();
    },
    { strategy: "document-ready" }
  );
  return (
    <dialog
      class="workspace-dialog address-dialog"
      aria-label={title}
      ref={dialog}
      preventdefault:cancel={busy.value}
      onClose$={(_, el) => {
        if (!busy.value && el.returnValue !== "saved") close$();
      }}
    >
      <h2>{title}</h2>
      {!client && !w.issuer.name ? (
        <div class="stack">
          <IssuerForm w={w} send={send} />
          <button type="button" onClick$={() => dialog.value?.close()}>
            Cancel
          </button>
        </div>
      ) : (
        <form
          class="client-editor stack"
          preventdefault:submit
          onSubmit$={formHandler(async (data) => {
            if (busy.value) return;
            const fields = readAddress(data);
            if (!fields.address || fields.address.length > 500) {
              failure.value = "Enter a billing address of up to 500 characters.";
              return;
            }
            const resource = original.client ?? original.business;
            const input = { ...original.client, ...fields, revision: resource?.revision ?? 0 };
            const key = JSON.stringify(input);
            if (retry.value?.key !== key) retry.value = { key, operation: crypto.randomUUID() };
            busy.value = true;
            const saved = await send(
              original.client ? "update_client" : "set_billing_address",
              input,
              retry.value.operation
            );
            busy.value = false;
            if (saved) {
              dialog.value?.close("saved");
              close$(fields.address);
            } else
              failure.value = "Couldn’t save this address. Check your connection or reopen to review recent changes.";
          })}
        >
          <p>
            Save for {client ? "this client" : "the workspace"} and use on new invoices. Issued documents stay
            unchanged.
          </p>
          <BillingAddressFields client={original.client ?? original.business} disabled={busy.value} />
          {failure.value && <small role="alert">{failure.value}</small>}
          <div class="row dialog-actions">
            <button type="button" disabled={busy.value} onClick$={() => dialog.value?.close()}>
              Cancel
            </button>
            <button class="primary" disabled={busy.value}>
              Save address
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
});

export const InvoiceSetup = component$(({ w, client, send }: { w: Workspace; client: string; send: Send }) => {
  const editing = useSignal<string>();
  const missing = w.clients.filter((c) => (!client || client === c.id) && !c.address && c.currency);
  const business = !w.issuer.name || !w.billingProfile?.address;
  if (!editing.value && !business && !missing.length) return null;
  return (
    <section class="invoice-setup" aria-label="Invoice setup">
      <div>
        <h2>Set up invoicing</h2>
        <small>Save your billing details once. You can edit either address from the invoice preview.</small>
      </div>
      <div class="setup-address-actions">
        {business && (
          <button aria-haspopup="dialog" onClick$={() => (editing.value = "issuer")}>
            <Icon icon={Plus} size={14} />
            Bill from
          </button>
        )}
        {missing.map((c) => (
          <button key={c.id} aria-haspopup="dialog" onClick$={() => (editing.value = c.id)}>
            <Icon icon={Plus} size={14} />
            Bill to · {c.name}
          </button>
        ))}
      </div>
      {editing.value && (
        <InvoiceAddress
          w={w}
          send={send}
          client={w.clients.find((c) => c.id === editing.value)}
          close$={() => (editing.value = undefined)}
        />
      )}
    </section>
  );
});
