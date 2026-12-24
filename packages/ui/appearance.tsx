import { Monitor, MoonStars, Sun } from "./icon.tsx";
import { SegmentedTabs } from "./primitives.tsx";
import { applyTheme, type Theme } from "./theme.ts";
import "./appearance.css";

export type { Theme } from "./theme.ts";
const modes = [
  { value: "system", label: "System", icon: Monitor },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: MoonStars }
] as const;

export function Appearance({ mode, change$ }: { mode: Theme; change$: (mode: Theme) => void }) {
  applyTheme(mode);
  return (
    <div class="appearance" data-mode={mode}>
      <SegmentedTabs label="Appearance" items={modes} value={mode} onChange$={change$} />
    </div>
  );
}
