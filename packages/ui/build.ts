import { readFileSync } from "node:fs";
import type { Plugin } from "vite-plus";

// Keep both packages self-contained. The font URL in the HTML must match
// the fingerprinted file from Fontsource's CSS, not a second copy.
const localAssets: Plugin = {
  name: "hours-local-assets",
  apply: "build",
  generateBundle() {
    const licenses = {
      "Bricolage-Grotesque-OFL": new URL(import.meta.resolve("@fontsource-variable/bricolage-grotesque/LICENSE")),
      "Phosphor-Icons-MIT": new URL("../LICENSE", import.meta.resolve("@phosphor-icons/core")),
      "TZDB-MIT": new URL("LICENSE", import.meta.resolve("@vvo/tzdb/package.json")),
      "tldts-MIT": new URL("LICENSE", import.meta.resolve("tldts/package.json"))
    };
    for (const [name, url] of Object.entries(licenses)) {
      this.emitFile({ type: "asset", fileName: `licenses/${name}.txt`, source: readFileSync(url) });
    }
  },
  transformIndexHtml(_, { bundle }) {
    const font = Object.keys(bundle ?? {}).find(
      (name) => name.includes("bricolage-grotesque-latin-wght-normal-") && name.endsWith(".woff2")
    );
    if (font)
      return [
        {
          tag: "link",
          attrs: { rel: "preload", as: "font", type: "font/woff2", crossorigin: "anonymous", href: `/${font}` },
          injectTo: "head-prepend"
        }
      ];
  }
};

// Write the title into the initial HTML, including sign-in and private routes.
// Both hosted environments use optimized production builds.
export function clientPlugins(local = false): Plugin[] {
  return [
    {
      name: "hours-page-titles",
      transformIndexHtml(html, { server }) {
        // WXT passes development HTML through both serve and build transforms.
        const prefix = local || server ? "[L] " : process.env.TARGET === "preview" ? "[P] " : "";
        return html.replace(/<title>(?!\[[LP]\] )/, `<title>${prefix}`);
      }
    },
    localAssets
  ];
}

// Both entrypoints render on the client, using local runtime QRLs (no SSR loader).
export const qwikClient = {
  plugins: clientPlugins(),
  define: { "globalThis.qRuntimeQrl": "true", __EXPERIMENTAL__: "{}" },
  optimizeDeps: { exclude: ["@qwik.dev/core"] },
  oxc: { jsx: { runtime: "automatic" as const, importSource: "@qwik.dev/core" } }
};
