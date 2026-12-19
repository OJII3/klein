import assert from "node:assert/strict";
import test from "node:test";

import {
  LocationFixValidationError,
  parseLocationFix,
  parseLocationFixInput,
} from "./location-fix";

test("accepts valid location input and keeps optional fields", () => {
  assert.deepEqual(
    parseLocationFixInput({
      latitude: 35.681236,
      longitude: 139.767125,
      accuracyMeters: 12,
      headingDegrees: 360,
      speedMetersPerSecond: 0,
    }),
    {
      latitude: 35.681236,
      longitude: 139.767125,
      accuracyMeters: 12,
      headingDegrees: 360,
      speedMetersPerSecond: 0,
    },
  );
  assert.deepEqual(parseLocationFixInput({ latitude: -90, longitude: -180 }), {
    latitude: -90,
    longitude: -180,
  });
});

test("rejects out-of-range, non-finite, and malformed location values", () => {
  const invalidInputs: unknown[] = [
    null,
    [],
    { latitude: 91, longitude: 0 },
    { latitude: -91, longitude: 0 },
    { latitude: 0, longitude: 181 },
    { latitude: 0, longitude: -181 },
    { latitude: Number.NaN, longitude: 0 },
    { latitude: Number.POSITIVE_INFINITY, longitude: 0 },
    { latitude: 0, longitude: 0, accuracyMeters: -1 },
    { latitude: 0, longitude: 0, headingDegrees: -1 },
    { latitude: 0, longitude: 0, headingDegrees: 361 },
    { latitude: 0, longitude: 0, speedMetersPerSecond: -0.1 },
    { latitude: "35.6", longitude: 139.7 },
  ];
  for (const input of invalidInputs) {
    assert.throws(
      () => parseLocationFixInput(input),
      LocationFixValidationError,
      JSON.stringify(input),
    );
  }
});

test("validates receivedAt on stored fixes", () => {
  assert.deepEqual(
    parseLocationFix({
      latitude: 35.68,
      longitude: 139.76,
      receivedAt: "2026-06-01T12:00:00.000Z",
    }),
    {
      latitude: 35.68,
      longitude: 139.76,
      receivedAt: "2026-06-01T12:00:00.000Z",
    },
  );
  assert.throws(
    () => parseLocationFix({ latitude: 35.68, longitude: 139.76, receivedAt: "not-a-date" }),
    LocationFixValidationError,
  );
  assert.throws(
    () => parseLocationFix({ latitude: 35.68, longitude: 139.76 }),
    LocationFixValidationError,
  );
});
