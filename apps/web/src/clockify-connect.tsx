import { component$, useId, useSignal, useTask$, type Signal } from "@qwik.dev/core";
import { clockifyRegion, Invalid, type ClockifyRegion } from "../../../packages/contracts/index.ts";
import {
  readClockify,
  regions,
  type ClockifyArchive,
  type ClockifyCheckpoint,
  type ClockifySource,
  type ClockifyPreview
} from "../../../packages/import/clockify-api.ts";
import { ArrowRight, Icon, Key, Lock } from "../../../packages/ui/icon.tsx";
import { Select } from "../../../packages/ui/select.tsx";
import { keyGuide } from "./clockify-guides.ts";
import { Guide } from "./import-guides.tsx";

type Props = {
  preview$: (snapshot: ClockifyPreview) => Promise<void>;
  checkpoint$: (source: ClockifySource) => Promise<ClockifyCheckpoint>;
  reading: Signal<boolean>;
  resume?: ClockifySource;
  previousRegion?: ClockifyRegion;
  archive?: ClockifyArchive;
};

const regionOptions = [
  { id: "auto", label: "Automatic" },
  ...Object.entries(regions).map(([id, label]) => ({ id, label }))
];

export const ClockifyConnect = component$((props: Props) => {
  const { preview$, previousRegion, archive, checkpoint$, reading, resume } = props;
  const id = useId();
  const running = useSignal<AbortController>();
  const progress = useSignal("");
  const percent = useSignal(0);
  const error = useSignal("");
  const region = useSignal("auto");
  const files = useSignal(resume?.pdfMode === "skip" ? "skip" : "include");
  useTask$(({ cleanup }) => cleanup(() => running.value?.abort()));

  if (running.value)
    return (
      <div class="clockify-progress">
        <div class="row">
          <strong role="status">{progress.value}</strong>
          <span>{percent.value}%</span>
        </div>
        <progress max={100} value={percent.value} aria-label="Clockify import progress" />
        <p>Nothing has been imported yet. If you leave, paste the key again to resume from the last saved page.</p>
        <button type="button" onClick$={() => running.value?.abort()}>
          {resume ? "Pause import" : "Cancel"}
        </button>
      </div>
    );

  return (
    <div class="clockify-connect">
      {resume ? (
        <p>
          Continue reading <strong>{resume.source}</strong> as {resume.user}. Paste your key again to pick up where you
          left off.
        </p>
      ) : (
        <p>Preview clients, projects, invoices and your own time. Available invoice PDFs are included by default.</p>
      )}
      <form
        autocomplete="off"
        preventdefault:submit
        onSubmit$={async (_, form) => {
          if (running.value) return;
          // Keep the key out of FormData, reactive state, saved drafts and Passo requests.
          const field = form.querySelector<HTMLInputElement>('input[type="password"]')!;
          const key = field.value.trim();
          field.value = "";
          const controller = new AbortController();
          running.value = controller;
          reading.value = true;
          error.value = "";
          try {
            const snapshot = await readClockify(key, {
              request: fetch,
              signal: controller.signal,
              region: region.value === "auto" ? undefined : clockifyRegion.parse(region.value),
              previousRegion,
              archive,
              pdfMode: files.value === "skip" ? "skip" : "include",
              checkpoint: checkpoint$,
              progress: (message, completed) => {
                progress.value = message;
                if (completed !== undefined) percent.value = completed;
              }
            });
            if (!controller.signal.aborted) await preview$(snapshot);
          } catch (e) {
            if (!controller.signal.aborted)
              error.value =
                e instanceof Invalid
                  ? e.message
                  : "Couldn’t reach Clockify. Check your connection or choose a data region under Advanced.";
          } finally {
            running.value = undefined;
            reading.value = false;
            progress.value = "";
          }
        }}
      >
        <div>
          <div class="row">
            <label for={id}>Clockify API key</label>
            <Guide key="guide" platform="Clockify" guide={keyGuide} />
          </div>
          <div class="clockify-key">
            <Icon icon={Key} size={19} />
            <input
              id={id}
              type="password"
              required
              autoComplete="off"
              spellcheck={false}
              placeholder="Paste your API key"
              aria-describedby={`${id}-info`}
            />
          </div>
          <details class="clockify-advanced">
            <summary>Advanced</summary>
            <Select
              label="Clockify data region"
              showLabel
              value={region.value}
              options={regionOptions}
              change$={(id) => (region.value = id)}
            />
            <small>
              This is where Clockify stores your workspace, not your location. Leave it on Automatic unless Clockify
              shows a specific region in Workspace settings → Security.
            </small>
            <Select
              label="Invoice PDFs"
              showLabel
              value={files.value}
              options={[
                { id: "include", label: "Include available PDFs" },
                { id: "skip", label: "Skip PDFs" }
              ]}
              change$={(id) => (files.value = id)}
            />
            <small>
              Each missing PDF uses one additional request. Copies are private and can include billing details.
            </small>
          </details>
        </div>
        <div class="clockify-key-info" id={`${id}-info`}>
          <Icon icon={Lock} size={18} />
          <div>
            <strong>How we use your key</strong>
            <p>
              Your browser sends the key directly to Clockify for read-only requests. Passo Hours never stores the key.
              You can resume the preview in this browser for 24 hours. Only confirmed records go to your workspace.
            </p>
            <p>Keys have your full Clockify permissions. Create a separate key and delete it after the preview.</p>
          </div>
        </div>
        {error.value && <div role="alert">{error.value}</div>}
        <div class="import-end">
          <button class="primary" type="submit">
            {resume ? "Resume import" : "Preview import"} <Icon icon={ArrowRight} />
          </button>
        </div>
      </form>
    </div>
  );
});
