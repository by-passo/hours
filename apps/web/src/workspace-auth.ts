import { createClient } from "@supabase/supabase-js";

export function workspaceAuth(googleCallback = false) {
  return createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, {
    auth: { flowType: "pkce", detectSessionInUrl: googleCallback }
  }).auth;
}
