import { localWorkspaceOrigins } from "./local.ts";

export const extensionPath = "/connect-extension";
export const challengePattern = /^[A-Za-z0-9_-]{43}$/;
export const approvalWindow = 5 * 60 * 1000;
export type HistoryRange = { from: number; until: number };

export function workspaceOrigin(value: string) {
  if (!URL.canParse(value)) return;
  const url = new URL(value);
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return;
  if (url.protocol === "https:" || (url.protocol === "http:" && localWorkspaceOrigins.includes(url.origin)))
    return url.origin;
}
