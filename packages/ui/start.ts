import loader from "@qwik.dev/core/qwikloader.js?url&no-inline";
import { initializeTheme } from "./theme.ts";
import "./styles.css";
// Qwik marks the package side-effect free. Load its event dispatcher as a
// local asset so production tree shaking cannot drop it and MV3 needs no eval.
const script = document.createElement("script");
script.type = "module";
script.src = loader;
document.head.append(script);
// In development Vite serves Qwik's unbundled runtime without replacing its
// optimizer globals. Initialize them before loading either client entrypoint.
Object.assign(globalThis, { __EXPERIMENTAL__: {}, qRuntimeQrl: true });
initializeTheme();
