import assert from "node:assert/strict";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import test from "node:test";

import { createTempDir } from "../../../testing/temp-dir";
import type { GeoPoint } from "../domain/geo";
import type { Place, Route, RouteStep, TravelMode } from "../domain/route";
import type {
  PlaceGeocoder,
  RouteMapRenderRequest,
  RouteMapRenderer,
  RoutePlanner,
} from "../ports/map-sources";
import { MapService } from "./map-service";

const ORIGIN: GeoPoint = { latitude: 35.65932, longitude: 139.7454623 };
const DESTINATION_POINT: GeoPoint = { latitude: 35.6812, longitude: 139.7671 };
const PLACE: Place = {
  name: "浜松町駅",
  address: "浜松町駅, 港区, 東京都, 日本",
  point: DESTINATION_POINT,
};
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

const STEPS: readonly RouteStep[] = [
  { instruction: "Walk west.", distanceMeters: 500, durationSeconds: 300 },
  { instruction: "Turn right at the station.", distanceMeters: 1_200, durationSeconds: 600 },
];

function createRoute(mode: TravelMode): Route {
  return {
    from: ORIGIN,
    to: DESTINATION_POINT,
    mode,
    distanceMeters: 1_700,
    durationSeconds: 900,
    geometry: [ORIGIN, { latitude: 35.67, longitude: 139.755 }, DESTINATION_POINT],
    steps: STEPS,
  };
}

function createPlanner(): RoutePlanner {
  return {
    async plan({ from, to, mode }) {
      return { ...createRoute(mode), from, to };
    },
  };
}

function createGeocoder(places: readonly Place[] = [PLACE]): PlaceGeocoder {
  return {
    async search() {
      return [...places];
    },
  };
}

test("geocodes, plans, renders, writes the PNG, and returns the route", async () => {
  await using temp = await createTempDir("klein-map-service-");
  const renderRequests: RouteMapRenderRequest[] = [];
  const renderer: RouteMapRenderer = {
    async render(input) {
      renderRequests.push(input);
      return PNG;
    },
  };
  const service = new MapService({
    geocoder: createGeocoder(),
    routePlanner: createPlanner(),
    renderer,
    imageDirectory: temp.path,
    now: () => 1_700_000_000_000,
  });

  const result = await service.createRouteMap({ destination: "浜松町駅", origin: ORIGIN });

  assert.equal(dirname(result.imagePath), temp.path);
  assert.match(basename(result.imagePath), /^route-1700000000000-[0-9a-f-]+\.png$/u);
  assert.equal(result.origin.latitude, ORIGIN.latitude);
  assert.equal(result.destination.name, "浜松町駅");
  assert.equal(result.route.mode, "foot");
  assert.equal(result.route.distanceMeters, 1_700);
  assert.deepEqual(result.imageBytes, PNG);
  assert.deepEqual(new Uint8Array(await readFile(result.imagePath)), PNG);
  assert.equal(renderRequests.length, 1);
  const renderRequest = renderRequests[0];
  assert.ok(renderRequest);
  assert.equal(renderRequest.width, 1200);
  assert.equal(renderRequest.height, 800);
  assert.deepEqual(renderRequest.markers, [
    { point: ORIGIN, kind: "start" },
    { point: DESTINATION_POINT, kind: "end" },
  ]);
  assert.equal(renderRequest.distanceMeters, 1_700);
  assert.equal(renderRequest.durationSeconds, 900);
});

test("keeps only the 20 newest route images", async () => {
  await using temp = await createTempDir("klein-map-service-");
  let now = 1_700_000_000_000;
  const service = new MapService({
    geocoder: createGeocoder(),
    routePlanner: createPlanner(),
    renderer: {
      async render() {
        return PNG;
      },
    },
    imageDirectory: temp.path,
    now: () => now,
  });

  const written: string[] = [];
  for (let index = 0; index < 21; index += 1) {
    now += 1_000;
    const result = await service.createRouteMap({ destination: "浜松町駅", origin: ORIGIN });
    written.push(result.imagePath);
  }

  const files = (await readdir(temp.path)).toSorted();
  assert.equal(files.length, 20);
  assert.ok(!files.includes(basename(written[0] ?? "")));
  assert.ok(files.includes(basename(written.at(-1) ?? "")));
});

test("fails with an actionable error when no place matches", async () => {
  await using temp = await createTempDir("klein-map-service-");
  const service = new MapService({
    geocoder: createGeocoder([]),
    routePlanner: createPlanner(),
    renderer: {
      async render() {
        return PNG;
      },
    },
    imageDirectory: temp.path,
  });

  await assert.rejects(
    () => service.createRouteMap({ destination: "曖昧な場所", origin: ORIGIN }),
    /No place found.*more specific place name or nearby landmark/iu,
  );
});

test("never overwrites an existing route image with the same timestamp", async () => {
  await using temp = await createTempDir("klein-map-service-");
  const existing = `${temp.path}/route-1700000000000.png`;
  await writeFile(existing, "OLD-IMAGE");
  const service = new MapService({
    geocoder: createGeocoder(),
    routePlanner: createPlanner(),
    renderer: {
      async render() {
        return PNG;
      },
    },
    imageDirectory: temp.path,
    now: () => 1_700_000_000_000,
  });

  const result = await service.createRouteMap({ destination: "浜松町駅", origin: ORIGIN });

  assert.notEqual(result.imagePath, existing);
  assert.equal(await readFile(existing, "utf8"), "OLD-IMAGE");
  assert.deepEqual(new Uint8Array(await readFile(result.imagePath)), PNG);
});

test("writes route images and created directories owner-only", async () => {
  if (process.platform === "win32") return;
  await using temp = await createTempDir("klein-map-service-");
  const imageDirectory = `${temp.path}/maps/routes`;
  const service = new MapService({
    geocoder: createGeocoder(),
    routePlanner: createPlanner(),
    renderer: {
      async render() {
        return PNG;
      },
    },
    imageDirectory,
  });

  const result = await service.createRouteMap({ destination: "浜松町駅", origin: ORIGIN });

  assert.equal((await stat(result.imagePath)).mode & 0o777, 0o600);
  assert.equal((await stat(imageDirectory)).mode & 0o777, 0o700);
  assert.equal((await stat(dirname(imageDirectory))).mode & 0o777, 0o700);
});
