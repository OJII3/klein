import assert from "node:assert/strict";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import test from "node:test";

import { isRecord, parseJson } from "@shared/kernel/type-guards";
import { createTempDir } from "../../../testing/temp-dir";
import { LocationCoordinator } from "../application/location-coordinator";
import { FileLocationStore } from "./file-location-store";

test("round-trips location fixes across restarts", async () => {
  await using temp = await createTempDir("klein-location-store-");
  const path = `${temp.path}/fixes.json`;
  const fixes = [
    {
      latitude: 35.681236,
      longitude: 139.767125,
      accuracyMeters: 12,
      headingDegrees: 90,
      speedMetersPerSecond: 1.4,
      receivedAt: "2026-06-01T12:00:00.000Z",
    },
    {
      latitude: 35.68,
      longitude: 139.76,
      receivedAt: "2026-06-01T12:01:00.000Z",
    },
  ];
  const store = new FileLocationStore(path);

  assert.deepEqual(await store.load(), []);
  await store.update(() => fixes);

  const restarted = new FileLocationStore(path);
  assert.deepEqual(await restarted.load(), fixes);
  if (process.platform !== "win32") {
    assert.equal((await stat(path)).mode & 0o777, 0o600);
  }
  assert.match(await readFile(path, "utf8"), /receivedAt/u);
});

test("tolerates missing and corrupt files", async () => {
  await using temp = await createTempDir("klein-location-store-");
  const missing = new FileLocationStore(`${temp.path}/missing/fixes.json`);
  assert.deepEqual(await missing.load(), []);

  const path = `${temp.path}/fixes.json`;
  await writeFile(path, "{not json", "utf8");
  const corrupt = new FileLocationStore(path);
  assert.deepEqual(await corrupt.load(), []);
  const quarantined = await readdir(`${temp.path}/corrupt`);
  assert.equal(quarantined.length, 1);
  assert.match(quarantined[0] ?? "", /fixes\.json\..*\.corrupt$/u);
});

test("quarantines a stored fix that fails validation", async () => {
  await using temp = await createTempDir("klein-location-store-");
  const path = `${temp.path}/fixes.json`;
  await writeFile(
    path,
    `${JSON.stringify({
      fixes: [{ latitude: 95, longitude: 139, receivedAt: "2026-06-01T12:00:00.000Z" }],
    })}\n`,
    "utf8",
  );

  const store = new FileLocationStore(path);
  assert.deepEqual(await store.load(), []);
  assert.equal((await readdir(`${temp.path}/corrupt`)).length, 1);
});

test("persists the coordinator's trimmed trail across restarts", async () => {
  await using temp = await createTempDir("klein-location-store-");
  const path = `${temp.path}/fixes.json`;
  let now = Date.parse("2026-06-01T12:00:00.000Z");
  const coordinator = new LocationCoordinator(new FileLocationStore(path), {
    now: () => now,
    trailWindowMs: 60_000,
    maxTrailFixes: 3,
  });
  await coordinator.load();

  for (let index = 0; index < 5; index += 1) {
    now += 10_000;
    await coordinator.record({ latitude: 35 + index, longitude: 139 });
  }

  const raw = parseJson(await readFile(path, "utf8"));
  assert.ok(isRecord(raw));
  const fixes = raw.fixes;
  assert.ok(Array.isArray(fixes));
  assert.deepEqual(
    fixes.map((fix) => (isRecord(fix) ? fix.latitude : undefined)),
    [37, 38, 39],
  );

  const restarted = new LocationCoordinator(new FileLocationStore(path), { now: () => now });
  await restarted.load();
  assert.deepEqual(
    (await restarted.recent()).map((fix) => fix.latitude),
    [37, 38, 39],
  );
});

test("merges concurrent coordinator writes against the latest stored trail", async () => {
  await using temp = await createTempDir("klein-location-store-");
  const path = `${temp.path}/fixes.json`;
  let now = Date.parse("2026-06-01T12:00:00.000Z");
  const first = new LocationCoordinator(new FileLocationStore(path), { now: () => now });
  const second = new LocationCoordinator(new FileLocationStore(path), { now: () => now });
  await first.load();
  await second.load();

  now += 1_000;
  await Promise.all([
    first.record({ latitude: 35.1, longitude: 139.1 }),
    second.record({ latitude: 35.2, longitude: 139.2 }),
  ]);

  const reloaded = new FileLocationStore(path);
  assert.deepEqual(
    (await reloaded.load()).map((fix) => fix.latitude).toSorted((a, b) => a - b),
    [35.1, 35.2],
  );
});
