import { localWorkspace, localWorkspaceOrigins } from "../../../packages/contracts/local.ts";

interface LocalRequest {
  socket: { remoteAddress?: string };
  headers: { host?: string; origin?: string };
  url?: string;
}

// Never derive a grant audience from an unchecked Host header. Even the two
// loopback aliases are separate origins for cookies, storage and OAuth.
export function localApiOrigin({ socket, headers, url }: LocalRequest) {
  if (socket.remoteAddress !== localWorkspace.hostname) return;
  const origin = localWorkspaceOrigins.find((allowed) => allowed === `http://${headers.host}`);
  if (!origin) return;
  const popup = url === "/api/extension" && headers.origin?.startsWith("chrome-extension://");
  if (headers.origin !== undefined && headers.origin !== origin && !popup) return;
  return origin;
}
