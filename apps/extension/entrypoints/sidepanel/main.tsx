import { component$, render, useSignal, useTask$ } from "@qwik.dev/core";
import { Appearance, type Theme } from "../../../../packages/ui/appearance.tsx";
import { ArrowSquareOut, Icon } from "../../../../packages/ui/icon.tsx";
import { logo, now } from "../../../../packages/ui/common.tsx";
import type { HistoryRange } from "../../../../packages/contracts/extension.ts";
import { AccessExpired } from "../../../../packages/ui/request.ts";
import {
  beginPairing,
  connectionState,
  defaultServer,
  disconnect,
  forgetConnection,
  timerRequest
} from "./connection.ts";
import { Weekly, type PopupData } from "./weekly.tsx";
import { historyRange } from "./history.ts";
import "./connect.css";

const Popup = component$(() => {
  const state = useSignal<PopupData>();
  const error = useSignal("");
  const connection = useSignal(connectionState);
  const busy = useSignal(false);
  const server = useSignal<HTMLInputElement>();
  const appearance = useSignal<Theme>((localStorage.getItem("appearance") as Theme) ?? "system");
  function change(mode: Theme) {
    appearance.value = mode;
    if (mode === "system") localStorage.removeItem("appearance");
    else localStorage.setItem("appearance", mode);
  }
  const send = async (action?: string, input?: unknown) => {
    if (busy.value) return false;
    const current = state.value;
    const device = localStorage.device;
    try {
      const data = await timerRequest(action, input, historyRange(now()));
      if (device !== localStorage.device || (!action && current !== state.value)) return false;
      state.value = data;
      connection.value = "connected";
      error.value = "";
      return true;
    } catch (e) {
      if (device !== localStorage.device || current !== state.value) return false;
      if (e instanceof AccessExpired) {
        if (connectionState() === "waiting") return false;
        forgetConnection();
        state.value = undefined;
        connection.value = "disconnected";
      }
      error.value = (e as Error).message;
      return false;
    }
  };
  const loadOlder = async (range: HistoryRange) => {
    const device = localStorage.device;
    try {
      const data = await timerRequest(undefined, undefined, range);
      if (device !== localStorage.device || !state.value) throw new Error("Connection changed.");
      return data;
    } catch (e) {
      if (device === localStorage.device && e instanceof AccessExpired && connectionState() !== "waiting") {
        forgetConnection();
        state.value = undefined;
        connection.value = "disconnected";
      }
      throw e;
    }
  };
  useTask$(({ track, cleanup }) => {
    const status = track(connection);
    if (status === "disconnected") return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      await send();
      if (!stopped) timer = setTimeout(refresh, status === "waiting" ? 1800 : 10000);
    };
    void refresh();
    cleanup(() => {
      stopped = true;
      clearTimeout(timer);
    });
  });
  async function leave() {
    if (busy.value) return;
    busy.value = true;
    try {
      await disconnect();
      state.value = undefined;
      connection.value = "disconnected";
      error.value = "";
    } catch {
      error.value = "Couldn’t reach Passo Hours. Retry or revoke this device from your profile.";
    } finally {
      busy.value = false;
    }
  }
  const w = state.value;
  if (w)
    return (
      <Weekly
        key="weekly"
        data={w}
        send={send}
        loadOlder$={loadOlder}
        server={localStorage.server}
        mode={appearance.value}
        change$={change}
        disconnect$={leave}
        error={error.value}
      />
    );
  return (
    <main class="connect">
      <div class="row">
        {logo()}
        <Appearance mode={appearance.value} change$={change} />
      </div>
      {error.value && <p role="alert">{error.value}</p>}
      {connection.value === "disconnected" ? (
        <form
          preventdefault:submit
          onSubmit$={async (_, form) => {
            if (busy.value) return;
            busy.value = true;
            try {
              const address = form.querySelector("details")?.open ? server.value!.value.trim() : defaultServer;
              await beginPairing(address);
              connection.value = "waiting";
              error.value = "";
            } catch (e) {
              error.value = (e as Error).message;
            } finally {
              busy.value = false;
            }
          }}
        >
          <h1>Track time from your toolbar</h1>
          <p>Approve access in your workspace, then return here to start tracking.</p>
          <button class="primary" disabled={busy.value}>
            Connect to Passo Hours <Icon icon={ArrowSquareOut} />
          </button>
          <details>
            <summary>Use another server</summary>
            <label>
              Server address
              <input
                type="text"
                inputMode="url"
                autoCapitalize="none"
                spellcheck={false}
                ref={server}
                value={defaultServer}
              />
            </label>
          </details>
        </form>
      ) : connection.value === "waiting" ? (
        <section>
          <h1>Waiting for approval</h1>
          <p>Allow the connection in the Passo Hours tab. This panel will connect automatically.</p>
          <button onClick$={leave} disabled={busy.value}>
            Cancel
          </button>
        </section>
      ) : (
        <section>
          <p role="status">Opening your workspace…</p>
          <button onClick$={leave} disabled={busy.value}>
            Disconnect
          </button>
        </section>
      )}
    </main>
  );
});
void render(document.getElementById("app")!, <Popup />);
