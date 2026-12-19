import assert from "node:assert/strict";
import test from "node:test";

import { isRecord } from "@shared/kernel/type-guards";

import { MAP_PROVIDER_USER_AGENT } from "./provider-user-agent";
import { ValhallaRoutePlanner } from "./valhalla-route-planner";

const FIXTURE_PAYLOAD = {
  trip: {
    summary: { length: 1.7, time: 900 },
    legs: [
      {
        shape: "so}~i@_dsgwC_cy@_cn@",
        maneuvers: [
          { instruction: "Walk west.", length: 0.5, time: 300 },
          { instruction: "Turn right at the station.", length: 1.2, time: 600 },
        ],
      },
    ],
  },
};

function encodePolyline6(points: readonly { latitude: number; longitude: number }[]): string {
  let lastLat = 0;
  let lastLon = 0;
  let output = "";
  for (const point of points) {
    const lat = Math.round(point.latitude * 1e6);
    const lon = Math.round(point.longitude * 1e6);
    output += encodeValue(lat - lastLat) + encodeValue(lon - lastLon);
    lastLat = lat;
    lastLon = lon;
  }
  return output;
}

function parseRequestBody(init: RequestInit | undefined): unknown {
  const body = init?.body;
  if (typeof body !== "string") throw new TypeError("Expected a string request body.");
  const parsed: unknown = JSON.parse(body);
  return parsed;
}

function encodeValue(value: number): string {
  let remaining = value < 0 ? ~(value << 1) : value << 1;
  let encoded = "";
  while (remaining >= 0x20) {
    encoded += String.fromCharCode((0x20 | (remaining & 0x1f)) + 63);
    remaining >>= 5;
  }
  encoded += String.fromCharCode(remaining + 63);
  return encoded;
}

test("plans a route with costing and decodes polyline geometry", async () => {
  const shape = encodePolyline6([
    { latitude: 35.65932, longitude: 139.7454623 },
    { latitude: 35.67, longitude: 139.755 },
    { latitude: 35.6812, longitude: 139.7671 },
  ]);
  let requestedBody: unknown;
  let requestedUserAgent: string | null = null;
  const planner = new ValhallaRoutePlanner({
    fetch: async (_input, init) => {
      requestedBody = parseRequestBody(init);
      requestedUserAgent = new Headers(init?.headers).get("user-agent");
      return Response.json({
        trip: {
          summary: { length: 1.7, time: 900 },
          legs: [
            {
              shape,
              maneuvers: FIXTURE_PAYLOAD.trip.legs[0]?.maneuvers,
            },
          ],
        },
      });
    },
  });

  const route = await planner.plan({
    from: { latitude: 35.65932, longitude: 139.7454623 },
    to: { latitude: 35.6812, longitude: 139.7671 },
    mode: "foot",
  });

  assert.deepEqual(requestedBody, {
    locations: [
      { lat: 35.65932, lon: 139.7454623 },
      { lat: 35.6812, lon: 139.7671 },
    ],
    costing: "pedestrian",
    units: "kilometers",
    language: "ja-JP",
  });
  assert.equal(requestedUserAgent, MAP_PROVIDER_USER_AGENT);
  assert.equal(route.mode, "foot");
  assert.equal(route.distanceMeters, 1_700);
  assert.equal(route.durationSeconds, 900);
  assert.equal(route.geometry.length, 3);
  assert.deepEqual(route.geometry[0], { latitude: 35.65932, longitude: 139.745462 });
  assert.deepEqual(route.geometry[2], { latitude: 35.6812, longitude: 139.7671 });
  assert.deepEqual(route.steps, [
    { instruction: "Walk west.", distanceMeters: 500, durationSeconds: 300 },
    { instruction: "Turn right at the station.", distanceMeters: 1_200, durationSeconds: 600 },
  ]);
});

test("maps travel modes to Valhalla costing models", async () => {
  const shape = encodePolyline6([
    { latitude: 35.65, longitude: 139.74 },
    { latitude: 35.66, longitude: 139.75 },
  ]);
  const costing: string[] = [];
  const planner = new ValhallaRoutePlanner({
    minIntervalMs: 0,
    fetch: async (_input, init) => {
      const body = parseRequestBody(init);
      if (!isRecord(body) || typeof body.costing !== "string") {
        throw new Error("Expected a costing in the request body.");
      }
      costing.push(body.costing);
      return Response.json({
        trip: {
          summary: { length: 1, time: 60 },
          legs: [{ shape, maneuvers: [{ instruction: "Go.", length: 1, time: 60 }] }],
        },
      });
    },
  });
  for (const mode of ["foot", "bicycle", "car"] as const) {
    await planner.plan({
      from: { latitude: 35.65, longitude: 139.74 },
      to: { latitude: 35.66, longitude: 139.75 },
      mode,
    });
  }
  assert.deepEqual(costing, ["pedestrian", "bicycle", "auto"]);
});

test("reports unreachable and invalid provider responses", async () => {
  const unreachable = new ValhallaRoutePlanner({
    fetch: async () => {
      throw new Error("offline");
    },
  });
  await assert.rejects(
    () =>
      unreachable.plan({
        from: { latitude: 35.65, longitude: 139.74 },
        to: { latitude: 35.66, longitude: 139.75 },
        mode: "foot",
      }),
    /unreachable.*retry/iu,
  );

  const invalid = new ValhallaRoutePlanner({
    fetch: async () => Response.json({ trip: { legs: [] } }),
  });
  await assert.rejects(
    () =>
      invalid.plan({
        from: { latitude: 35.65, longitude: 139.74 },
        to: { latitude: 35.66, longitude: 139.75 },
        mode: "foot",
      }),
    /invalid route response.*retry/iu,
  );
});

test("throttles concurrent route requests to one per second", async () => {
  const shape = encodePolyline6([
    { latitude: 35.65, longitude: 139.74 },
    { latitude: 35.66, longitude: 139.75 },
  ]);
  let now = 1_000;
  const sleeps: number[] = [];
  let requests = 0;
  const planner = new ValhallaRoutePlanner({
    now: () => now,
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
      now += milliseconds;
    },
    fetch: async () => {
      requests += 1;
      return Response.json({
        trip: {
          summary: { length: 1, time: 60 },
          legs: [{ shape, maneuvers: [{ instruction: "Go.", length: 1, time: 60 }] }],
        },
      });
    },
  });
  const request = {
    from: { latitude: 35.65, longitude: 139.74 },
    to: { latitude: 35.66, longitude: 139.75 },
    mode: "foot" as const,
  };

  await Promise.all([planner.plan(request), planner.plan(request)]);

  assert.equal(requests, 2);
  assert.deepEqual(sleeps, [1_000]);
});

test("reports no-route responses as permanent failures without retry guidance", async () => {
  for (const status of [400, 404]) {
    const planner = new ValhallaRoutePlanner({
      fetch: async () => new Response("no path", { status }),
    });
    await assert.rejects(
      () =>
        planner.plan({
          from: { latitude: 35.65, longitude: 139.74 },
          to: { latitude: 35.66, longitude: 139.75 },
          mode: "foot",
        }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /No route was found in foot mode/iu);
        assert.match(error.message, /nearby landmark or another travel mode/iu);
        assert.doesNotMatch(error.message, /retry|wait/iu);
        return true;
      },
    );
  }
});

test("keeps rate limits and server errors transient", async () => {
  for (const status of [429, 503]) {
    const planner = new ValhallaRoutePlanner({
      fetch: async () => new Response("busy", { status }),
    });
    await assert.rejects(
      () =>
        planner.plan({
          from: { latitude: 35.65, longitude: 139.74 },
          to: { latitude: 35.66, longitude: 139.75 },
          mode: "foot",
        }),
      new RegExp(`HTTP ${status}.*retry`, "iu"),
    );
  }
});
