import assert from "node:assert/strict";
import test from "node:test";

import { createStubWebUiDependencies } from "@klein/webui-api/testing";

import { createCloudflareAccessAuthorizer, isLoopbackHost } from "./cloudflare-access";
import { startWebUi } from "./elysia-webui-app";

test("authorizer allows Cloudflare Access and loopback requests only", () => {
  const authorize = createCloudflareAccessAuthorizer();

  assert.equal(
    authorize(
      new Request("https://klein.example.com/api/health", {
        headers: { "cf-access-authenticated-user-email": "owner@example.com" },
      }),
    ),
    true,
  );
  assert.equal(authorize(new Request("http://127.0.0.1:4310/api/health")), true);
  assert.equal(authorize(new Request("http://[::1]:4310/api/health")), true);
  assert.equal(authorize(new Request("https://klein.example.com/api/health")), false);
});

test("recognizes loopback host spellings", () => {
  assert.equal(isLoopbackHost("127.0.0.1"), true);
  assert.equal(isLoopbackHost("localhost"), true);
  assert.equal(isLoopbackHost("::1"), true);
  assert.equal(isLoopbackHost("[::1]"), true);
  assert.equal(isLoopbackHost("0.0.0.0"), false);
});

test("refuses a non-loopback bind when the tunnel is enabled", async () => {
  await assert.rejects(
    () =>
      startWebUi({
        ...createStubWebUiDependencies(),
        host: "0.0.0.0",
        port: 0,
        staticDirectory: "/nonexistent",
        cloudflaredEnabled: true,
        tunnelToken: "token",
      }),
    /loopback host/u,
  );
});
