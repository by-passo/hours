import { component$, useConstant, useSignal, useVisibleTask$ } from "@qwik.dev/core";
import type { Client, Workspace } from "../../../packages/contracts/index.ts";
import { formHandler, type Send } from "../../../packages/ui/common.tsx";
import { Icon, Plus } from "../../../packages/ui/icon.tsx";
import { SearchPicker } from "../../../packages/ui/search-picker.tsx";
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

export type InvoiceSetup = { business: boolean; missing: Client[]; message: string };

export function invoiceSetup(w: Workspace, client: string): InvoiceSetup | undefined {
  const missing = w.clients.filter((c) => (!client || client === c.id) && !c.address && c.currency);
  const business = !w.issuer.name || !w.billingProfile?.address;
  if (!business && !missing.length) return;
  if (!missing.length) return { business, missing, message: "Add your billing details." };
  const addresses = missing.length === 1 ? "a client address" : `${missing.length} client addresses`;
  return { business, missing, message: business ? `Add your details and ${addresses}.` : `Add ${addresses}.` };
}

type SetupProps = {
  setup: InvoiceSetup;
  edit$: (client?: Client) => void;
};

export const InvoiceSetupActions = component$(({ setup, edit$ }: SetupProps) => {
  const { business, missing } = setup;
  return (
    <>
      {business && (
        <button type="button" aria-haspopup="dialog" onClick$={() => edit$()}>
          <Icon icon={Plus} size={14} />
          Bill from
        </button>
      )}
      {missing.length === 1 && (
        <button type="button" aria-haspopup="dialog" onClick$={() => edit$(missing[0])}>
          <Icon icon={Plus} size={14} />
          <span class="billing-recipient" title={missing[0].name}>
            Bill to · {missing[0].name}
          </span>
        </button>
      )}
      {missing.length > 1 && (
        <SearchPicker
          compact
          label="Choose client"
          list="Billing clients"
          placeholder="Search clients"
          selected={{ id: "", label: "Bill to" }}
          matches={(query) =>
            missing
              .filter((client) => client.name.toLowerCase().includes(query.trim().toLowerCase()))
              .map((client) => ({ id: client.id, label: client.name, detail: client.currency ?? undefined }))
          }
          change$={(id) => {
            const client = missing.find((item) => item.id === id);
            if (client) edit$(client);
          }}
        />
      )}
    </>
  );
});
