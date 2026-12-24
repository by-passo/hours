import { readFileSync, writeFileSync } from "node:fs";
import { artifactIdentity } from "./artifact-identity.ts";

const [, , action, target, commit] = process.argv;
if ((action !== "write" && action !== "verify") || (target !== "preview" && target !== "production") || !commit)
  throw new Error("Choose write or verify, preview or production, and the full commit SHA.");
const path = ".ci-build/identity.json";
const expected = JSON.stringify(artifactIdentity(process.cwd(), target, commit, process.env));
if (action === "write") writeFileSync(path, `${expected}\n`);
else if (readFileSync(path, "utf8").trim() !== expected)
  throw new Error("The deployment artifact, commit or public target configuration changed after validation.");
console.log(`Deployment artifact ${action === "write" ? "recorded" : "verified"} for ${target}.`);
