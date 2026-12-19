import { component$, render, useSignal } from "@qwik.dev/core";
import {
  Timer,
  field,
  formHandler,
  logo,
  resume,
  theme,
  tick,
  type TimerData
} from "../../../../packages/ui/common.tsx";
import { request } from "../../../../packages/ui/request.ts";
import type { Workspace } from "../../../../packages/contracts/index.ts";
import { localWorkspaceOrigins } from "../../../../packages/contracts/local.ts";
import { duration } from "../../../../packages/tracking/index.ts";

type Data = TimerData & Pick<Workspace, "theme">;
const allowedOrigin = (origin: string) => localWorkspaceOrigins.includes(origin) || origin.startsWith("https://");
const Popup = component$(() => {
  const state = useSignal<Data>();
  const error = useSignal("");
  const paired = useSignal(!!localStorage.token && allowedOrigin(localStorage.server ?? ""));
  const appearance = useSignal<Data["theme"]["mode"]>("system");
  const send = async (action?: string, input?: unknown) => {
    try {
      state.value = await request<Data>(localStorage.server + "/api/extension", localStorage.token, {
        action,
        input,
        operation: crypto.randomUUID()
      });
      error.value = "";
      return true;
    } catch (e) {
      error.value = (e as Error).message;
      if (error.value === "Access expired or revoked.") state.value = undefined;
      return false;
    }
  };
  const started = useSignal(false);
  if (paired.value && !started.value) {
    started.value = true;
    void send();
    setInterval(() => void send(), 10000);
  }
  const w = state.value;
  return (
    <main>
      <div class="row">
        {logo()}
        {theme(w?.theme.mode ?? appearance.value, (mode) =>
          w ? send("set_theme", { mode, revision: w.theme.revision }) : (appearance.value = mode)
        )}
      </div>
      {error.value && <p role="alert">{error.value}</p>}
      {!paired.value ? (
        <form
          preventdefault:submit
          onSubmit$={formHandler((f) => {
            const url = new URL(field(f, "server"));
            if (!allowedOrigin(url.origin)) {
              error.value = `Use HTTPS or ${localWorkspaceOrigins.join(" or ")} for local development.`;
              return;
            }
            localStorage.server = url.origin;
            localStorage.token = field(f, "token").trim();
            paired.value = true;
          })}
        >
          <p>Connect using Settings → Extension in Passo Hours.</p>
          <label>
            Workspace URL
            <input name="server" type="url" required placeholder="https://…" />
          </label>
          <label>
            Pairing token
            <input type="password" name="token" required />
          </label>
          <button class="primary">Connect</button>
        </form>
      ) : (
        <>
          {w && (
            <>
              <Timer data={w} send={send} />
              <h2>Recent work</h2>
              {w.entries
                .filter((e) => e.end)
                .slice(0, 6)
                .map((e) => (
                  <div class="row" key={e.id}>
                    <div>
                      {e.memo || "Untitled"}
                      <small>
                        {w.projects.find((p) => p.id === e.project)?.name} · {duration(e.end! - e.start)}
                      </small>
                    </div>
                    {resume(w.entries, e, send)}
                  </div>
                ))}
            </>
          )}
          <div class="row">
            <a href={localStorage.server} target="_blank" rel="noreferrer">
              Open workspace ↗
            </a>
            <button
              onClick$={() => {
                localStorage.clear();
                location.reload();
              }}
            >
              Disconnect
            </button>
          </div>
        </>
      )}
    </main>
  );
});
void render(document.getElementById("app")!, <Popup />);
setInterval(tick, 1000);
