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
  assert.match(String(invalidBody.message), /must be >= 1/u);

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

test("maps malformed JSON bodies to a 400 with security headers", async () => {
  const app = createWebUiApp(createStubWebUiDependencies());

  const response = await app.handle(
    new Request("http://localhost/api/location/fixes", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost" },
      body: "{bad",
    }),
  );
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    status: 400,
    code: "invalid_body",
    message: "Invalid request body",
  });
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("cache-control"), "no-store");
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
      headers: { "content-type": "application/json", origin: "http://localhost" },
      body: JSON.stringify({ latitude: 91, longitude: 139.7 }),
    }),
  );
  assert.equal(invalid.status, 422);

  const created = await app.handle(
    new Request("http://localhost/api/location/fixes", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost" },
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
        headers: { "content-type": "application/json", origin: "http://localhost" },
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

test("returns 405 when location sharing is disabled", async () => {
  const app = createWebUiApp(createStubWebUiDependencies({ location: undefined }));

  const response = await app.handle(
    new Request("http://localhost/api/location/fixes", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost" },
      body: JSON.stringify({ latitude: 35.1, longitude: 139.1 }),
    }),
  );
  assert.equal(response.status, 405);
  assert.deepEqual(await response.json(), {
    status: 405,
    code: "method_not_allowed",
    message: "Location sharing is disabled",
  });
});

test("returns 405 when user memory editing is disabled", async () => {
  const app = createWebUiApp(
    createStubWebUiDependencies({
      userMemory: {
        list: async () => [],
        read: async () => undefined,
      },
    }),
  );

  const response = await app.handle(
    new Request("http://localhost/api/memory/user/123", {
      method: "DELETE",
      headers: { origin: "http://localhost" },
    }),
  );
  assert.equal(response.status, 405);
  assert.deepEqual(await response.json(), {
    status: 405,
    code: "method_not_allowed",
    message: "User memory editing is disabled",
  });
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

test("rejects state-changing requests without a matching Origin", async () => {
  const app = createWebUiApp(createStubWebUiDependencies());

  const missing = await app.handle(
    new Request("http://localhost/api/location/fixes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ latitude: 35.1, longitude: 139.1 }),
    }),
  );
  assert.equal(missing.status, 403);
  assert.deepEqual(await missing.json(), {
    status: 403,
    code: "forbidden",
    message: "Origin is required for state-changing requests",
  });

  const crossSite = await app.handle(
    new Request("http://localhost/api/location/fixes", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ latitude: 35.1, longitude: 139.1 }),
    }),
  );
  assert.equal(crossSite.status, 403);
  assert.equal(assertRecord(await crossSite.json()).code, "forbidden");

  const deleted = await app.handle(
    new Request("http://localhost/api/memory/user/123", {
      method: "DELETE",
      headers: { origin: "https://evil.example" },
    }),
  );
  assert.equal(deleted.status, 403);
});

test("rejects DNS rebinding Host headers and accepts configured public hosts", async () => {
  const app = createWebUiApp(createStubWebUiDependencies(), {
    allowedHosts: ["klein.example.com"],
  });

  const rebound = await app.handle(
    new Request("http://evil.example/api/location/fixes", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "evil.example",
        origin: "http://evil.example",
      },
      body: JSON.stringify({ latitude: 35.1, longitude: 139.1 }),
    }),
  );
  assert.equal(rebound.status, 403);

  const publicRead = await app.handle(
    new Request("https://klein.example.com/api/health", {
      headers: { host: "klein.example.com" },
    }),
  );
  assert.equal(publicRead.status, 200);

  const publicWrite = await app.handle(
    new Request("https://klein.example.com/api/location/fixes", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "klein.example.com",
        origin: "https://klein.example.com",
      },
      body: JSON.stringify({ latitude: 35.1, longitude: 139.1 }),
    }),
  );
  assert.equal(publicWrite.status, 201);

  const proxiedWrite = await app.handle(
    new Request("http://localhost:4310/api/location/fixes", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost:4310",
        origin: "https://klein.example.com",
      },
      body: JSON.stringify({ latitude: 35.1, longitude: 139.1 }),
    }),
  );
  assert.equal(proxiedWrite.status, 201);
});

test("adds security headers to successful and rejected responses", async () => {
  const app = createWebUiApp(createStubWebUiDependencies());

  for (const response of [
    await app.handle(new Request("http://localhost/api/health")),
    await app.handle(new Request("http://localhost/api/nope")),
    await app.handle(
      new Request("http://localhost/api/location/fixes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ latitude: 35.1, longitude: 139.1 }),
      }),
    ),
  ]) {
    assert.match(response.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/u);
    assert.equal(response.headers.get("x-frame-options"), "DENY");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) assert.fail("Expected JSON object");
  return value;
}
