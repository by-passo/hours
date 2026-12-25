import { configureAuth } from "./supabase-auth.ts";
import { releaseTarget } from "./targets.ts";

const target = process.argv[2];
const selected = releaseTarget(target, process.env);
const google = await configureAuth(
  selected,
  {
    token: process.env.SUPABASE_ACCESS_TOKEN ?? "",
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET
  },
  fetch
);
console.log(`Verified ${target} Auth redirects and both Passo Hours email templates.`);
if (!google) {
  const message = `Enable Google in Supabase Auth for ${target} and register ${selected.url}/auth/v1/callback in Google Cloud.`;
  if (target === "production") throw new Error(message);
  console.warn(`::warning::${message}`);
}
