import "../../../../packages/ui/start.ts";
import "../../../../packages/ui/scroll.css";
import "../../../../packages/ui/scroll-feedback.ts";
import "./shell.css";
// Qwik RC6's development sync$ check calls new Function(), forbidden in
// extension pages. Keep Vite hot updates, but use CSP-safe handlers in MV3.
Object.assign(globalThis, { qDev: false });
// Resolve this browser's explicit override before loading the panel UI.
document.documentElement.dataset.theme = localStorage.getItem("appearance") ?? "system";
void import("./main.tsx");
