import assert from "node:assert/strict";
import test from "node:test";

import type { LocationFix } from "@klein/webui-api";
import { mergeFixes } from "./merge-fixes";

test("mergeFixes preserves distinct fixes that share a receivedAt timestamp", () => {
  const timestamp = "2026-06-01T12:00:00.000Z";
  const older: LocationFix = { latitude: 35, longitude: 139, receivedAt: timestamp };
  const newer: LocationFix = { latitude: 36, longitude: 140, receivedAt: timestamp };

  const merged = mergeFixes([], [older, newer]);

  assert.deepEqual(merged, [older, newer]);
});

test("mergeFixes removes exact duplicates and sorts by receivedAt", () => {
  const later: LocationFix = {
    latitude: 35.2,
    longitude: 139.2,
    accuracyMeters: 8,
    receivedAt: "2026-06-01T12:00:10.000Z",
  };
  const earlier: LocationFix = {
    latitude: 35.1,
    longitude: 139.1,
    accuracyMeters: 5,
    receivedAt: "2026-06-01T12:00:00.000Z",
  };

  const merged = mergeFixes([later], [earlier, later, earlier]);

  assert.deepEqual(merged, [earlier, later]);
});
