import { component$ } from "@qwik.dev/core";
import { Cloud, CloudArrowUp, CloudCheck, CloudWarning, Icon, Lock } from "../../../packages/ui/icon.tsx";
import type { DraftStatus } from "./draft-autosave.ts";

const labels = {
  ready: "Saves as you edit",
  private: "Private draft",
  saving: "Saving draft…",
  saved: "Draft saved",
  blocked: "Not saved",
  failed: "Save unconfirmed"
};
const icons = { ready: Cloud, private: Lock, saving: CloudArrowUp, saved: CloudCheck, warning: CloudWarning };

type Props = { state: DraftStatus["state"] | "ready" | "private" };

export const DraftSaveStatus = component$(({ state }: Props) => {
  // Keep one announcement and one animation from the first edit through the write.
  const shown = state === "pending" ? "saving" : state;
  const mark = shown === "blocked" || shown === "failed" ? "warning" : shown;
  return (
    <span class="draft-save-status" role="status" aria-atomic="true" data-mark={mark}>
      <span class="draft-save-icon" aria-hidden="true">
        {Object.entries(icons).map(([name, icon]) => (
          <span key={name} data-active={mark === name}>
            <Icon icon={icon} size={18} />
          </span>
        ))}
      </span>
      <span class="draft-save-label" key={shown}>
        {labels[shown]}
      </span>
    </span>
  );
});
