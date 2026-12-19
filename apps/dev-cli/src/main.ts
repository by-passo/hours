import { fileURLToPath } from "node:url";
import { runCli } from "./cli/run-cli.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
try {
  process.exitCode = await runCli(process.argv.slice(2), root);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
