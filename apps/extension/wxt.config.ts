import { defineConfig } from "wxt";
import { localExtension } from "../../packages/contracts/local.ts";
import { clientPlugins, qwikClient } from "../../packages/ui/build.ts";
export default defineConfig({
  manifestVersion: 3,
  dev: {
    server: {
      host: localExtension.hostname,
      port: Number(localExtension.port),
      origin: localExtension.origin,
      strictPort: true
    }
  },
  webExt: { disabled: true },
  zip: { artifactTemplate: "passo-hours-{{version}}-chrome.zip" },
  manifest: {
    version: process.env.HOURS_EXTENSION_VERSION,
    name: "Passo Hours",
    description: "Start, stop and resume work in your Passo Hours workspace.",
    minimum_chrome_version: "114",
    permissions: ["sidePanel"],
    action: { default_title: "Passo Hours" }
  },
  vite: ({ command }) => ({ ...qwikClient, plugins: clientPlugins(command === "serve") })
});
