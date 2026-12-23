import {
  approvalWindow,
  extensionPath,
  workspaceOrigin,
  type HistoryRange
} from "../../../../packages/contracts/extension.ts";
import { digest } from "../../../../packages/contracts/digest.ts";
import { localWorkspaceOrigins } from "../../../../packages/contracts/local.ts";
import { AccessExpired, request } from "../../../../packages/ui/request.ts";
import type { PopupData } from "./weekly.tsx";

// A development/unconfigured unpacked build uses the same loopback alias as the
// web sign-in flow. The distributed build supplies a public HTTPS origin.
export const defaultServer = import.meta.env.WXT_WORKSPACE_URL || localWorkspaceOrigins[1];

export function connectionState() {
  const origin = workspaceOrigin(localStorage.server ?? "");
  if (origin && localStorage.token) return "connected";
  if (origin && localStorage.device && Number(localStorage.approvalUntil) > Date.now()) return "waiting";
  if (localStorage.device || localStorage.token) forgetConnection();
  return "disconnected";
}

export function forgetConnection() {
  for (const key of ["device", "token", "server", "approvalUntil"]) localStorage.removeItem(key);
}

export async function beginPairing(address: string) {
  const server = workspaceOrigin(address);
  if (!server) throw new Error("Enter the HTTPS address of your Passo Hours server, without a path.");
  const device = crypto.randomUUID() + crypto.randomUUID();
  const challenge = await digest(device);
  forgetConnection();
  localStorage.server = server;
  localStorage.device = device;
  localStorage.approvalUntil = String(Date.now() + approvalWindow);
  // Persist the request before opening the approval tab. That tab receives
  // only the public challenge, not the device credential.
  window.open(`${server}${extensionPath}#${challenge}`, "_blank", "noopener,noreferrer");
}

function endpoint() {
  const origin = workspaceOrigin(localStorage.server ?? "");
  if (!origin) throw new AccessExpired("Connect to a workspace first.");
  return origin + "/api/extension";
}

export async function disconnect() {
  if (localStorage.device) {
    await request(endpoint(), localStorage.device, { action: "disconnect_extension" });
  }
  forgetConnection();
}

export async function timerRequest(action?: string, input?: unknown, history?: HistoryRange) {
  const url = endpoint();
  const body = {
    action,
    input,
    operation: crypto.randomUUID(),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    history
  };
  const access = localStorage.token;
  const device = localStorage.device;
  if (access) {
    try {
      return await request<PopupData>(url, access, body);
    } catch (error) {
      if (!(error instanceof AccessExpired) || !device) throw error;
    }
  }
  if (!device) throw new AccessExpired("Connect again to track time.");
  const { token } = await request<{ token: string }>(url, device, { action: "renew_extension" });
  if (!token || localStorage.device !== device) throw new AccessExpired("Connection changed.");
  localStorage.token = token;
  localStorage.removeItem("approvalUntil");
  // Only retry a rejected request, using the original operation ID.
  return request<PopupData>(url, token, body);
}
