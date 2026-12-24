import { onboardingContext } from "../../../packages/contracts/onboarding.ts";

type Config = { endpoint: string; website: string };
const events = [
  "setup_completed",
  "setup_updated",
  "client_created",
  "project_created",
  "timer_started",
  "timer_stopped",
  "timer_switched",
  "invoice_draft_saved",
  "invoice_issued",
  "import_completed"
] as const;
type EventName = (typeof events)[number];
const actions: Record<string, EventName> = {
  start_workspace: "setup_completed",
  upsert_setup: "setup_updated",
  create_client: "client_created",
  create_project: "project_created",
  start_timer: "timer_started",
  stop_timer: "timer_stopped",
  switch_timer: "timer_switched",
  save_invoice_draft: "invoice_draft_saved",
  issue_invoice: "invoice_issued",
  import_clockify: "import_completed"
};

export function analyticsConfig(origin?: string, website?: string): Config | undefined {
  if (
    !origin ||
    !website ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(website)
  )
    return;
  if (!URL.canParse(origin)) return;
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    return;
  return { endpoint: `${url.origin}/api/send`, website };
}

const configured = analyticsConfig(import.meta.env.VITE_UMAMI_URL, import.meta.env.VITE_UMAMI_WEBSITE_ID);
const key = (account: string) => `hours:analytics:${account}`;
const seen = new Set<string>();
export const analyticsAvailable = () => !!configured;
export const analyticsProvider = () => (configured ? new URL(configured.endpoint).origin : undefined);

export function analyticsConsent(account: string) {
  try {
    return localStorage.getItem(key(account)) === "yes";
  } catch {
    return false;
  }
}

export function setAnalyticsConsent(account: string, enabled: boolean) {
  try {
    if (enabled) localStorage.setItem(key(account), "yes");
    else localStorage.removeItem(key(account));
    return true;
  } catch {
    return false;
  }
}

export async function sendAnalytics(
  config: Config | undefined,
  consent: boolean,
  privacy: boolean,
  event: string,
  context?: unknown,
  request: typeof fetch = fetch
) {
  if (!config || !consent || privacy || !events.includes(event as EventName)) return false;
  if (context !== undefined && event !== "setup_completed" && event !== "setup_updated") return false;
  const parsed = context === undefined ? undefined : onboardingContext.safeParse(context);
  if (parsed && !parsed.success) return false;
  const payload = {
    website: config.website,
    // Never send a private route, URL, referrer, name, account ID or amount.
    url: "/product",
    name: event,
    ...(parsed?.success && { data: parsed.data })
  };
  try {
    const result = await request(config.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "event", payload }),
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      cache: "no-store",
      keepalive: true
    });
    return result.ok;
  } catch {
    return false;
  }
}

export function trackAction(account: string, action: string, input?: unknown, operation?: string) {
  const event = actions[action];
  if (!event) return;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  const privacy = nav.doNotTrack === "1" || nav.globalPrivacyControl === true;
  if (!configured || privacy || !analyticsConsent(account)) return;
  const attempt = operation ? `${account}:${operation}` : undefined;
  if (attempt && seen.has(attempt)) return;
  if (attempt) {
    seen.add(attempt);
    if (seen.size > 256) seen.delete(seen.values().next().value!);
  }
  const context =
    (event === "setup_completed" || event === "setup_updated") && input && typeof input === "object"
      ? (input as { context?: unknown }).context
      : undefined;
  void sendAnalytics(configured, true, false, event, context);
}
