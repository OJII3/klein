import assert from "node:assert/strict";
import test from "node:test";

import type { LocationFix } from "@modules/location/domain/location-fix";
import type { LocationReader } from "@modules/location/ports/location-store";
import { isRecord } from "@shared/kernel/type-guards";
import { createStubExtensionToolContext } from "../../testing/test-stubs";
import { createLocationTools } from "./location";

const NOW = Date.parse("2026-06-01T12:00:00.000Z");

function createReader(fixes: readonly LocationFix[]): LocationReader {
  return {
    async latest() {
      return fixes.at(-1) ?? null;
    },
    async recent(options = {}) {
      if (options.since === undefined) return fixes;
      const sinceMs = Date.parse(options.since);
      return fixes.filter((fix) => Date.parse(fix.receivedAt) >= sinceMs);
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

test("returns the latest fix, age, and a downsampled trail", async () => {
  const fixes: LocationFix[] = Array.from({ length: 30 }, (_, index) => ({
    latitude: 35.68 + index * 0.0001,
    longitude: 139.76,
    accuracyMeters: 10,
    receivedAt: new Date(NOW - (30 - index) * 20_000).toISOString(),
  }));
  const reader = createReader(fixes);
  const [tool] = createLocationTools(reader, { now: () => NOW });
  assert.ok(tool);
  const result = await tool.execute(
    "tool-call",
    {},
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );
  const text = textOf(result);

  assert.match(text, /Latest fix: fresh/u);
  assert.match(text, /age_seconds: 20/u);
  assert.match(text, /latitude: 35\.6829/u);
  assert.match(text, /Recent trail/u);
  const details = assertRecord(result.details);
  assert.equal(details.status, "ok");
  const latest = assertRecord(details.latest);
  assert.equal(latest.ageSeconds, 20);
  const trail = Array.isArray(details.trail) ? details.trail : [];
  assert.equal(trail.length, 12);
  const firstFix = fixes[0];
  const lastFix = fixes.at(-1);
  assert.ok(firstFix);
  assert.ok(lastFix);
  assert.deepEqual(trail[0], {
    ...firstFix,
    ageSeconds: 600,
  });
  assert.deepEqual(trail.at(-1), {
    ...lastFix,
    ageSeconds: 20,
  });
});

test("reports a stale fix and tells the agent to ask the owner to keep the page open", async () => {
  const fix: LocationFix = {
    latitude: 35.68,
    longitude: 139.76,
    receivedAt: new Date(NOW - 180_000).toISOString(),
  };
  const [tool] = createLocationTools(createReader([fix]), { now: () => NOW });
  assert.ok(tool);
  const result = await tool.execute(
    "tool-call",
    {},
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );
  const text = textOf(result);

  assert.match(text, /Latest fix: stale/u);
  assert.match(text, /age_seconds: 180/u);
  assert.match(text, /older than 2 minutes/u);
  assert.match(text, /location page/u);
  const details = assertRecord(result.details);
  assert.equal(details.status, "stale");
  assert.equal(assertRecord(details.latest).ageSeconds, 180);
});

test("reports an empty state when no fix has been recorded", async () => {
  const [tool] = createLocationTools(createReader([]), { now: () => NOW });
  assert.ok(tool);
  const result = await tool.execute(
    "tool-call",
    {},
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );
  const text = textOf(result);

  assert.match(text, /No location fix/u);
  assert.match(text, /Start sharing/u);
  assert.match(text, /location page/u);
  const details = assertRecord(result.details);
  assert.equal(details.status, "empty");
  assert.equal(details.latest, null);
});
