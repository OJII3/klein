import assert from "node:assert/strict";
import test from "node:test";

import type { LocationFix } from "@modules/location/domain/location-fix";
import type { LocationReader } from "@modules/location/ports/location-store";
import type { GeoPoint } from "@modules/map/domain/geo";
import type { RouteMapRequest, RouteMapService } from "@modules/map/ports/map-sources";
import { isRecord } from "@shared/kernel/type-guards";
import { createStubExtensionToolContext } from "../../testing/test-stubs";
import { createRouteMapTools } from "./route-map";

const NOW = Date.parse("2026-06-01T12:00:00.000Z");
const ORIGIN: GeoPoint = { latitude: 35.65932, longitude: 139.7454623 };
const DESTINATION_POINT: GeoPoint = { latitude: 35.6812, longitude: 139.7671 };

function createReader(fixes: readonly LocationFix[]): LocationReader {
  return {
    async latest() {
      return fixes.at(-1) ?? null;
    },
    async recent() {
      return fixes;
    },
  };
}

function createMapService(onCall?: (request: RouteMapRequest) => void): RouteMapService {
  return {
    async createRouteMap(request) {
      onCall?.(request);
      return {
        imagePath: "/state/maps/routes/route-123.png",
        imageBytes: new Uint8Array([1, 2, 3]),
        route: {
          from: request.origin,
          to: DESTINATION_POINT,
          mode: request.mode ?? "foot",
          distanceMeters: 1_700,
          durationSeconds: 900,
          geometry: [request.origin, DESTINATION_POINT],
          steps: [
            { instruction: "Walk west.", distanceMeters: 500, durationSeconds: 300 },
            {
              instruction: "Turn right at the station.",
              distanceMeters: 1_200,
              durationSeconds: 600,
            },
          ],
        },
        destination: {
          name: "浜松町駅",
          address: "浜松町駅, 港区, 東京都, 日本",
          point: DESTINATION_POINT,
        },
        origin: request.origin,
      };
    },
  };
}

function assertRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) assert.fail("Expected object");
  return value;
}

function textOf(result: { content: readonly unknown[] }): string {
  const block = result.content[0];
  return isRecord(block) && block.type === "text" && typeof block.text === "string"
    ? block.text
    : "";
}

test("creates a route map from a fresh fix and returns the send-image next action", async () => {
  const fix: LocationFix = {
    latitude: ORIGIN.latitude,
    longitude: ORIGIN.longitude,
    receivedAt: new Date(NOW - 20_000).toISOString(),
  };
  const calls: RouteMapRequest[] = [];
  const [tool] = createRouteMapTools(
    createReader([fix]),
    createMapService((request) => calls.push(request)),
    {
      now: () => NOW,
    },
  );
  assert.ok(tool);
  const result = await tool.execute(
    "tool-call",
    { destination: "浜松町駅", mode: "bicycle" },
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );
  const text = textOf(result);

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { destination: "浜松町駅", origin: ORIGIN, mode: "bicycle" });
  assert.match(text, /image_path: \/state\/maps\/routes\/route-123\.png/u);
  assert.match(text, /mode: bicycle/u);
  assert.match(text, /distance: 1\.7 km/u);
  assert.match(text, /duration: 15 min/u);
  assert.match(text, /age_seconds: 20/u);
  assert.match(text, /destination: 浜松町駅/u);
  assert.match(text, /1\. Walk west\./u);
  assert.match(
    text,
    /call discord_send_image with source = \/state\/maps\/routes\/route-123\.png/u,
  );
  assert.ok(
    text.includes(
      "Map data © OpenStreetMap contributors (https://www.openstreetmap.org/copyright, https://www.openstreetmap.org/fixthemap)",
    ),
  );
  const details = assertRecord(result.details);
  assert.equal(details.status, "ok");
  assert.equal(details.imagePath, "/state/maps/routes/route-123.png");
  assert.equal(details.distanceMeters, 1_700);
  assert.equal(details.durationSeconds, 900);
  assert.equal(details.mode, "bicycle");
  assert.equal(assertRecord(details.origin).ageSeconds, 20);
  assert.equal(assertRecord(details.destination).name, "浜松町駅");
  assert.equal(Array.isArray(details.steps) ? details.steps.length : 0, 2);
});

test("defaults to foot mode and skips the service when the fix is stale", async () => {
  const staleFix: LocationFix = {
    latitude: ORIGIN.latitude,
    longitude: ORIGIN.longitude,
    receivedAt: new Date(NOW - 180_000).toISOString(),
  };
  let calls = 0;
  const [tool] = createRouteMapTools(
    createReader([staleFix]),
    createMapService(() => {
      calls += 1;
    }),
    { now: () => NOW },
  );
  assert.ok(tool);
  const result = await tool.execute(
    "tool-call",
    { destination: "浜松町駅" },
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );
  const text = textOf(result);

  assert.equal(calls, 0);
  assert.match(text, /stale/u);
  assert.match(text, /location page/u);
  assert.match(text, /Start sharing/u);
  const details = assertRecord(result.details);
  assert.equal(details.status, "stale");
  assert.equal(details.mode, "foot");
  assert.equal(details.ageSeconds, 180);
});

test("skips the service and reports empty when no fix exists", async () => {
  let calls = 0;
  const [tool] = createRouteMapTools(
    createReader([]),
    createMapService(() => {
      calls += 1;
    }),
    { now: () => NOW },
  );
  assert.ok(tool);
  const result = await tool.execute(
    "tool-call",
    { destination: "浜松町駅", mode: "car" },
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );
  const text = textOf(result);

  assert.equal(calls, 0);
  assert.match(text, /No location fix/u);
  assert.match(text, /location page/u);
  assert.match(text, /Start sharing/u);
  assert.equal(assertRecord(result.details).status, "empty");
});

test("surfaces provider errors to the agent", async () => {
  const fix: LocationFix = {
    latitude: ORIGIN.latitude,
    longitude: ORIGIN.longitude,
    receivedAt: new Date(NOW - 5_000).toISOString(),
  };
  const failingMap: RouteMapService = {
    async createRouteMap() {
      throw new Error('No place found for "unknown". Try a more specific place name.');
    },
  };
  const [tool] = createRouteMapTools(createReader([fix]), failingMap, { now: () => NOW });
  assert.ok(tool);
  const context = await createStubExtensionToolContext();
  await assert.rejects(
    () => tool.execute("tool-call", { destination: "unknown" }, undefined, undefined, context),
    /No place found.*more specific/iu,
  );
});

test("refuses a fix with an invalid timestamp without outputting NaN", async () => {
  const invalidFix: LocationFix = {
    latitude: ORIGIN.latitude,
    longitude: ORIGIN.longitude,
    receivedAt: "not-a-date",
  };
  let calls = 0;
  const [tool] = createRouteMapTools(
    createReader([invalidFix]),
    createMapService(() => {
      calls += 1;
    }),
    { now: () => NOW },
  );
  assert.ok(tool);
  const result = await tool.execute(
    "tool-call",
    { destination: "浜松町駅" },
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );
  const text = textOf(result);

  assert.equal(calls, 0);
  assert.match(text, /stale/u);
  assert.doesNotMatch(text, /NaN/u);
  const details = assertRecord(result.details);
  assert.equal(details.status, "stale");
  assert.equal("ageSeconds" in details, false);
});
