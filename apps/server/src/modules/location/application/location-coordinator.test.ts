import assert from "node:assert/strict";
import test from "node:test";

import type { LocationFix } from "../domain/location-fix";
import type { LocationTrailRepository } from "../ports/location-store";
import { LocationCoordinator } from "./location-coordinator";

class MemoryRepository implements LocationTrailRepository {
  fixes: readonly LocationFix[] = [];
  saves = 0;

  async load(): Promise<readonly LocationFix[]> {
    return this.fixes;
  }

  async update(
    mutate: (current: readonly LocationFix[]) => readonly LocationFix[],
  ): Promise<readonly LocationFix[]> {
    this.saves += 1;
    this.fixes = mutate(this.fixes);
    return this.fixes;
  }
}

test("stamps receivedAt and serves the latest fix and recent trail", async () => {
  const repository = new MemoryRepository();
  const times = [
    "2026-06-01T11:00:00.000Z",
    "2026-06-01T11:30:00.000Z",
    "2026-06-01T11:59:00.000Z",
  ].map((value) => Date.parse(value));
  let now = times[0] ?? 0;
  const coordinator = new LocationCoordinator(repository, { now: () => now });

  now = times[0] ?? 0;
  const first = await coordinator.record({ latitude: 35.68, longitude: 139.76 });
  now = times[1] ?? 0;
  await coordinator.record({ latitude: 35.69, longitude: 139.77, accuracyMeters: 10 });
  now = times[2] ?? 0;
  const third = await coordinator.record({ latitude: 35.7, longitude: 139.78 });

  assert.equal(first.receivedAt, "2026-06-01T11:00:00.000Z");
  assert.equal(third.receivedAt, "2026-06-01T11:59:00.000Z");
  assert.deepEqual(await coordinator.latest(), third);
  assert.deepEqual(
    (await coordinator.recent({ since: "2026-06-01T11:15:00.000Z" })).map((fix) => fix.receivedAt),
    ["2026-06-01T11:30:00.000Z", "2026-06-01T11:59:00.000Z"],
  );
  assert.equal((await coordinator.latest())?.accuracyMeters, undefined);
});

test("trims the trail by age and maximum length on write", async () => {
  const repository = new MemoryRepository();
  let now = Date.parse("2026-06-01T12:00:00.000Z");
  const coordinator = new LocationCoordinator(repository, {
    now: () => now,
    trailWindowMs: 60_000,
    maxTrailFixes: 3,
  });

  for (let index = 0; index < 5; index += 1) {
    now = Date.parse("2026-06-01T12:00:00.000Z") + index * 10_000;
    await coordinator.record({ latitude: 35 + index, longitude: 139 });
  }

  assert.deepEqual(
    (await coordinator.recent()).map((fix) => fix.latitude),
    [37, 38, 39],
  );
  assert.deepEqual(
    repository.fixes.map((fix) => fix.latitude),
    [37, 38, 39],
  );

  now = Date.parse("2026-06-01T12:05:00.000Z");
  await coordinator.record({ latitude: 40, longitude: 139 });
  assert.deepEqual(
    (await coordinator.recent()).map((fix) => fix.latitude),
    [40],
  );
});

test("serializes concurrent writes without losing fixes", async () => {
  const repository = new MemoryRepository();
  let now = Date.parse("2026-06-01T12:00:00.000Z");
  const coordinator = new LocationCoordinator(repository, {
    now: () => {
      now += 1_000;
      return now;
    },
  });

  await Promise.all([
    coordinator.record({ latitude: 35.1, longitude: 139.1 }),
    coordinator.record({ latitude: 35.2, longitude: 139.2 }),
  ]);

  assert.deepEqual(
    (await coordinator.recent()).map((fix) => fix.latitude),
    [35.1, 35.2],
  );
});
