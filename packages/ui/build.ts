// Both entrypoints render on the client, using local runtime QRLs (no SSR loader).
export const qwikClient = {
  define: { "globalThis.qRuntimeQrl": "true", __EXPERIMENTAL__: "{}" },
  optimizeDeps: { exclude: ["@qwik.dev/core"] },
  oxc: { jsx: { runtime: "automatic" as const, importSource: "@qwik.dev/core" } }
};
