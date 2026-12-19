import assert from "node:assert/strict";
import test from "node:test";

import { distanceMeters, GeoPointValidationError, parseGeoPoint } from "./geo";

test("parses valid geo points and rejects out-of-range values", () => {
  assert.deepEqual(parseGeoPoint({ latitude: 35.65932, longitude: 139.7454623 }), {
    latitude: 35.65932,
    longitude: 139.7454623,
  });
  for (const input of [
    null,
    [],
    { latitude: 91, longitude: 0 },
    { latitude: 0, longitude: 181 },
    { latitude: Number.NaN, longitude: 0 },
    { latitude: "35", longitude: 139 },
  ]) {
    assert.throws(() => parseGeoPoint(input), GeoPointValidationError, JSON.stringify(input));
  }
});

test("measures distance with the haversine formula", () => {
  const tokyo = { latitude: 35.681236, longitude: 139.767125 };
  const shimbashi = { latitude: 35.65932, longitude: 139.7454623 };
  const distance = distanceMeters(tokyo, shimbashi);
  assert.ok(distance > 2_800 && distance < 3_200, `unexpected distance ${distance}`);
  assert.equal(distanceMeters(tokyo, tokyo), 0);
});
