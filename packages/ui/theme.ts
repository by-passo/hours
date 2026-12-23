import type { Workspace } from "../contracts/index.ts";

export type Theme = Workspace["theme"]["mode"];
type Palette = "light" | "dark";

export function resolvedTheme(mode: Theme, system: Palette): Palette {
  return mode === "system" ? system : mode;
}

let initialized = false;
let wantedMode: Theme | undefined;
let wantedSystem: Palette = "light";
let queued = false;
let transitionId = 0;

// One listener per document; closing the popup or navigating away disposes it.
export function initializeTheme() {
  if (initialized) return;
  initialized = true;
  const media = matchMedia("(prefers-color-scheme: dark)");
  wantedSystem = media.matches ? "dark" : "light";
  document.documentElement.dataset.systemTheme = wantedSystem;
  media.addEventListener("change", (event) => {
    wantedSystem = event.matches ? "dark" : "light";
    updateTheme();
  });
}

export function applyTheme(mode: Theme) {
  initializeTheme();
  wantedMode = mode;
  updateTheme();
}

function updateTheme() {
  const root = document.documentElement;
  if (queued) return;
  const currentMode = root.dataset.theme as Theme | undefined;
  const currentSystem = root.dataset.systemTheme as Palette;
  const nextMode = wantedMode ?? currentMode;
  const commit = () => {
    if (wantedMode) root.dataset.theme = wantedMode;
    root.dataset.systemTheme = wantedSystem;
    queued = false;
  };
  if (
    !currentMode ||
    !nextMode ||
    resolvedTheme(currentMode, currentSystem) === resolvedTheme(nextMode, wantedSystem) ||
    !document.startViewTransition ||
    matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)").matches
  ) {
    commit();
    return;
  }
  // Reveal one complete, high-contrast palette over the other rather than
  // interpolating text and backgrounds through an unreadable middle gray.
  queued = true;
  const id = ++transitionId;
  root.dataset.themeTransition = "true";
  try {
    const transition = document.startViewTransition(commit);
    void transition.finished
      .catch(() => {})
      .then(() => {
        if (transitionId === id) delete root.dataset.themeTransition;
      });
  } catch {
    delete root.dataset.themeTransition;
    commit();
  }
}
