import { expect, test } from "vite-plus/test";
import { localWorkspace } from "../../../packages/contracts/local.ts";
import { localApiOrigin } from "./local-origin.ts";

const host = `localhost:${localWorkspace.port}`;
const request = {
  socket: { remoteAddress: "127.0.0.1" },
  url: "/api/member",
  headers: { host, origin: `http://${host}` }
};

test("local config, workspace and grant URLs use the browser's exact loopback origin", () => {
  for (const name of [host, localWorkspace.host]) {
    const origin = `http://${name}`;
    expect(localApiOrigin({ ...request, headers: { host: name, origin } })).toBe(origin);
    expect(localApiOrigin({ ...request, url: "/api/config", headers: { host: name } })).toBe(origin);
  }
});

test("reject remote peers, unexpected hosts and other origins, including a different loopback origin", () => {
  expect(localApiOrigin({ ...request, socket: { remoteAddress: "192.0.2.10" } })).toBeUndefined();
  for (const name of ["localhost:8080", `other.${host}`, `user@${host}`, "example.com"]) {
    expect(localApiOrigin({ ...request, headers: { host: name } })).toBeUndefined();
  }
  for (const origin of ["https://example.com", localWorkspace.origin, "null", "chrome-extension://example"]) {
    expect(localApiOrigin({ ...request, headers: { host, origin } })).toBeUndefined();
  }
  expect(
    localApiOrigin({ ...request, url: "/api/extension", headers: { host, origin: "chrome-extension://example" } })
  ).toBe(`http://${host}`);
});
