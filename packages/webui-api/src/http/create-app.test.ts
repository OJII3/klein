import assert from "node:assert/strict";
import test from "node:test";

import { createStubWebUiDependencies } from "../testing";
import { createWebUiApp } from "./create-app";
import { WebUiBadRequestError } from "./errors";

test("returns a unified error body for validation and not-found failures", async () => {
  const app = createWebUiApp(createStubWebUiDependencies());

  const invalid = await app.handle(new Request("http://localhost/api/tools?days=0"));
  assert.equal(invalid.status, 422);
  const invalidBody = assertRecord(await invalid.json());
  assert.equal(invalidBody.status, 422);
  assert.equal(invalidBody.code, "validation_failed");
  assert.match(String(invalidBody.message), /greater or equal/u);

  const fractional = await app.handle(new Request("http://localhost/api/tools?days=7.5"));
  assert.equal(fractional.status, 422);
  assert.deepEqual(await fractional.json(), {
    status: 422,
    code: "validation_failed",
    message: "days must be an integer between 1 and 365",
  });

  const missing = await app.handle(new Request("http://localhost/api/nope"));
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), {
    status: 404,
    code: "not_found",
    message: "Not found",
  });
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
  assert.deepEqual(await response.json(), {
    status: 400,
    code: "bad_request",
    message: "Invalid log cursor",
  });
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
  assert.deepEqual(await response.json(), {
    status: 500,
    code: "internal_error",
    message: "Internal server error",
  });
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
  assert.deepEqual(await response.json(), {
    status: 500,
    code: "internal_error",
    message: "Internal server error",
  });
  assert.equal(logged, 1);
});

test("records and reads location fixes through the Elysia app", async () => {
  const app = createWebUiApp(createStubWebUiDependencies());

  const initial = await app.handle(new Request("http://localhost/api/location/latest"));
  assert.equal(initial.status, 200);
  assert.equal(await initial.json(), null);

  const invalid = await app.handle(
    new Request("http://localhost/api/location/fixes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ latitude: 91, longitude: 139.7 }),
    }),
  );
  assert.equal(invalid.status, 422);

  const created = await app.handle(
    new Request("http://localhost/api/location/fixes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        latitude: 35.681236,
        longitude: 139.767125,
        accuracyMeters: 12,
        headingDegrees: 90,
        speedMetersPerSecond: 1.4,
      }),
    }),
  );
  assert.equal(created.status, 201);
  const createdBody = assertRecord(await created.json());
  assert.equal(createdBody.latitude, 35.681236);
  assert.equal(createdBody.longitude, 139.767125);
  assert.equal(createdBody.accuracyMeters, 12);
  assert.equal(createdBody.headingDegrees, 90);
  assert.equal(createdBody.speedMetersPerSecond, 1.4);
  assert.equal(typeof createdBody.receivedAt, "string");

  const latest = await app.handle(new Request("http://localhost/api/location/latest"));
  assert.equal(latest.status, 200);
  assert.deepEqual(await latest.json(), createdBody);

  const trail = await app.handle(new Request("http://localhost/api/location/trail"));
  assert.equal(trail.status, 200);
  assert.deepEqual(await trail.json(), [createdBody]);
});

test("returns location trail oldest first and empty when location is disabled", async () => {
  const disabled = createWebUiApp(createStubWebUiDependencies({ location: undefined }));
  const disabledTrail = await disabled.handle(new Request("http://localhost/api/location/trail"));
  assert.equal(disabledTrail.status, 200);
  assert.deepEqual(await disabledTrail.json(), []);

  const app = createWebUiApp(createStubWebUiDependencies());
  const created: unknown[] = [];
  for (const fix of [
    { latitude: 35.1, longitude: 139.1 },
    { latitude: 35.2, longitude: 139.2 },
  ]) {
    const response = await app.handle(
      new Request("http://localhost/api/location/fixes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(fix),
      }),
    );
    assert.equal(response.status, 201);
    created.push(await response.json());
  }
  const trail = await app.handle(new Request("http://localhost/api/location/trail"));
  assert.equal(trail.status, 200);
  assert.deepEqual(await trail.json(), created);
});

test("rejects /api requests when the authorizer denies access", async () => {
  const app = createWebUiApp(createStubWebUiDependencies(), {
    authorizeRequest: async () => false,
  });

  const response = await app.handle(new Request("http://localhost/api/health"));
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), {
    status: 401,
    code: "unauthorized",
    message: "Unauthorized",
  });
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) assert.fail("Expected JSON object");
  return value;
}
