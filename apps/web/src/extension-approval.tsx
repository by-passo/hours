import { component$, Fragment, useSignal } from "@qwik.dev/core";
import { approvalWindow, challengePattern, extensionPath } from "../../../packages/contracts/extension.ts";
import { logo, type Send } from "../../../packages/ui/common.tsx";
import { Check, Icon, PuzzlePiece } from "../../../packages/ui/icon.tsx";
import type { Member } from "./settings.tsx";

// Survive a sign-in redirect without putting the challenge in a query,
// redirect URI or browser history. It cannot be used as a bearer token.
export function prepareApproval() {
  if (!location.hash) return;
  const challenge = location.hash.slice(1);
  history.replaceState(null, "", extensionPath);
  sessionStorage.removeItem("extensionApproval");
  if (challengePattern.test(challenge)) {
    sessionStorage.extensionApproval = challenge;
    sessionStorage.extensionUntil = String(Date.now() + approvalWindow);
  }
}

function clearApproval() {
  sessionStorage.removeItem("extensionApproval");
  sessionStorage.removeItem("extensionUntil");
}

export const ExtensionApproval = component$(({ w, send }: { w: Member; send: Send }) => {
  const pending = useSignal(false);
  const approved = useSignal(false);
  const challenge = sessionStorage.getItem("extensionApproval") ?? "";
  const valid = challengePattern.test(challenge) && Number(sessionStorage.extensionUntil) > Date.now();
  return (
    <main class="center">
      {logo()}
      <section class="card stack">
        {approved.value ? (
          <Fragment key="approved">
            <h1>
              <Icon icon={Check} size={24} /> Connection approved
            </h1>
            <p>Return to the Passo Hours side panel to finish connecting. You can close this tab.</p>
            <a href="/tracker">Open workspace</a>
          </Fragment>
        ) : valid ? (
          <Fragment key="request">
            <h1>Connect the extension?</h1>
            <div>
              <strong>{w.profile?.name || w.issuer.name || "My workspace"}</strong>
              <small>
                {w.accountEmail || "Shared local workspace"} · {location.host}
              </small>
            </div>
            <p>
              For 30 days, the side panel can show projects, client names and your time history, including descriptions,
              and start, switch or stop your timer. It can’t access invoices, prices or the pages you browse.
            </p>
            <small>Only approve a connection you just started in the extension. Revoke it in Settings → Profile.</small>
            <button
              class="primary"
              disabled={pending.value}
              onClick$={async () => {
                if (pending.value) return;
                pending.value = true;
                if (
                  Number(sessionStorage.extensionUntil) > Date.now() &&
                  (await send("approve_extension", { challenge }))
                ) {
                  clearApproval();
                  approved.value = true;
                }
                pending.value = false;
              }}
            >
              <Icon icon={PuzzlePiece} /> Allow connection
            </button>
            <button
              disabled={pending.value}
              onClick$={() => {
                clearApproval();
                location.replace("/tracker");
              }}
            >
              Cancel
            </button>
          </Fragment>
        ) : (
          <Fragment key="expired">
            <h1>Start from the extension</h1>
            <p>Open Passo Hours in your browser toolbar and choose Connect to Passo Hours for a new request.</p>
          </Fragment>
        )}
      </section>
    </main>
  );
});
