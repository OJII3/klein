import assert from "node:assert/strict";
import test from "node:test";

import { createStubWebUiDependencies } from "../testing";
import { createWebUiApp } from "./create-app";
import { WebUiBadRequestError } from "./errors";

test("returns a unified error body for validation and not-found failures", async () => {
  const app = createWebUiApp(createStubWebUiDependencies());

  const invalid = await app.handle(new Request("http://localhost/api/tools?days=0"));
  assert.equal(invalid.status, 422);
  assert.match(JSON.stringify(await invalid.json()), /greater or equal/u);

  const fractional = await app.handle(new Request("http://localhost/api/tools?days=7.5"));
  assert.equal(fractional.status, 400);
  assert.deepEqual(await fractional.json(), {
    error: "days must be an integer between 1 and 365",
  });

  const missing = await app.handle(new Request("http://localhost/api/nope"));
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "Not found" });
});

test("maps typed bad-request errors from readers to 400 without string matching", async () => {
  const app = createWebUiApp(
    createStubWebUiDependencies({
      pinoLogs: {
        list: async () => {
          throw new WebUiBadRequestError("Invalid log cursor");
        },
      },
    }),
  );

  const response = await app.handle(new Request("http://localhost/api/logs?cursor=bad"));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Invalid log cursor" });
});

test("hides unknown reader failures behind a 500 error body", async () => {
  const app = createWebUiApp(
    createStubWebUiDependencies({
      pinoLogs: {
        list: async () => {
          throw new Error("secret internal detail");
        },
      },
    }),
  );

  const response = await app.handle(new Request("http://localhost/api/logs"));
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "Internal server error" });
});

test("maps response validation failures to a logged 500", async () => {
  let logged = 0;
  const app = createWebUiApp({
    ...createStubWebUiDependencies({
      toolUsage: {
        read: async () => {
          const report = {
            totalCalls: 1,
            totalErrors: 0,
            sessionCount: 0,
            tools: [],
            mcpServers: [],
            daily: [],
          };
          Reflect.deleteProperty(report, "sessionCount");
          return report;
        },
      },
    }),
    logger: {
      error: () => {
        logged += 1;
      },
    },
  });

  const response = await app.handle(new Request("http://localhost/api/tools"));
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "Internal server error" });
  assert.equal(logged, 1);
});

test("rejects /api requests when the authorizer denies access", async () => {
  const app = createWebUiApp(createStubWebUiDependencies(), {
    authorizeRequest: async () => false,
  });

  const response = await app.handle(new Request("http://localhost/api/health"));
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "Unauthorized" });
});
