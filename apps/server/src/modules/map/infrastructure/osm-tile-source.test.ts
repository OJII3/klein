import assert from "node:assert/strict";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import test from "node:test";

import { Resvg } from "@resvg/resvg-js";

import { createTempDir } from "../../../testing/temp-dir";
import { OsmTileSource } from "./osm-tile-source";
import { MAP_PROVIDER_USER_AGENT } from "./provider-user-agent";

function fetchInputUrl(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

function solidPng(color: string) {
  return Uint8Array.from(
    new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="${color}"/></svg>`,
    )
      .render()
      .asPng(),
  );
}

test("caches tiles on disk and sends the identifying user agent", async () => {
  await using temp = await createTempDir("klein-osm-tiles-");
  const png = solidPng("#aabbcc");
  const requests: { url: string; userAgent: string | null }[] = [];
  const source = new OsmTileSource({
    cacheDirectory: temp.path,
    fetch: async (input, init) => {
      const headers = new Headers(init?.headers);
      requests.push({ url: fetchInputUrl(input), userAgent: headers.get("user-agent") });
      return new Response(png, { status: 200, headers: { "content-type": "image/png" } });
    },
  });

  const first = await source.getTile({ z: 15, x: 29100, y: 12900 });
  const second = await source.getTile({ z: 15, x: 29100, y: 12900 });

  assert.deepEqual(first, png);
  assert.deepEqual(second, png);
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.url, "https://tile.openstreetmap.org/15/29100/12900.png");
  assert.equal(requests[0]?.userAgent, MAP_PROVIDER_USER_AGENT);
  const cached = await readFile(`${temp.path}/15/29100/12900.png`);
  assert.deepEqual(new Uint8Array(cached), png);
});

test("refetches expired tiles and reports non-200 responses clearly", async () => {
  await using temp = await createTempDir("klein-osm-tiles-");
  const png = solidPng("#aabbcc");
  let now = Date.now();
  let requests = 0;
  const source = new OsmTileSource({
    cacheDirectory: temp.path,
    now: () => now,
    cacheTtlMs: 1_000,
    fetch: async () => {
      requests += 1;
      return new Response(png, { status: 200 });
    },
  });
  await source.getTile({ z: 15, x: 1, y: 1 });
  now += 2_000;
  await source.getTile({ z: 15, x: 1, y: 1 });
  assert.equal(requests, 2);

  const failing = new OsmTileSource({
    cacheDirectory: `${temp.path}/failing`,
    fetch: async () => new Response("busy", { status: 429 }),
  });
  await assert.rejects(
    () => failing.getTile({ z: 15, x: 2, y: 2 }),
    /HTTP 429.*tile 15\/2\/2.*Retry/u,
  );
});

test("limits concurrent tile fetches to two", async () => {
  await using temp = await createTempDir("klein-osm-tiles-");
  const png = solidPng("#aabbcc");
  let active = 0;
  let peak = 0;
  const source = new OsmTileSource({
    cacheDirectory: temp.path,
    fetch: async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise<void>((resolve) => {
        setTimeout(() => resolve(), 5);
      });
      active -= 1;
      return new Response(png, { status: 200 });
    },
  });

  await Promise.all([1, 2, 3, 4, 5, 6].map((x) => source.getTile({ z: 15, x, y: 1 })));
  assert.ok(peak <= 2, `peak concurrency ${peak}`);
  assert.equal(peak, 2);
});

test("refetches cached tiles whose body cannot be decoded", async () => {
  await using temp = await createTempDir("klein-osm-tiles-");
  const corrupt = Uint8Array.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...new TextEncoder().encode("GARBAGE"),
  ]);
  await mkdir(`${temp.path}/15/1`, { recursive: true });
  await writeFile(`${temp.path}/15/1/1.png`, corrupt);
  const png = solidPng("#aabbcc");
  let requests = 0;
  const source = new OsmTileSource({
    cacheDirectory: temp.path,
    fetch: async () => {
      requests += 1;
      return new Response(png, { status: 200 });
    },
  });

  const tile = await source.getTile({ z: 15, x: 1, y: 1 });

  assert.equal(requests, 1);
  assert.deepEqual(tile, png);
  assert.deepEqual(new Uint8Array(await readFile(`${temp.path}/15/1/1.png`)), png);
});

test("deduplicates concurrent fetches of the same tile", async () => {
  await using temp = await createTempDir("klein-osm-tiles-");
  const png = solidPng("#aabbcc");
  let requests = 0;
  const source = new OsmTileSource({
    cacheDirectory: temp.path,
    fetch: async () => {
      requests += 1;
      await new Promise<void>((resolve) => {
        setTimeout(() => resolve(), 20);
      });
      return new Response(png, { status: 200 });
    },
  });

  const tiles = await Promise.all(
    Array.from({ length: 10 }, () => source.getTile({ z: 15, x: 3, y: 4 })),
  );

  assert.equal(requests, 1);
  assert.ok(tiles.every((tile) => tile.length === png.length));
});

test("writes tile cache files and directories owner-only", async () => {
  if (process.platform === "win32") return;
  await using temp = await createTempDir("klein-osm-tiles-");
  const source = new OsmTileSource({
    cacheDirectory: `${temp.path}/tiles`,
    fetch: async () => new Response(solidPng("#aabbcc"), { status: 200 }),
  });

  await source.getTile({ z: 15, x: 29100, y: 12900 });

  assert.equal((await stat(`${temp.path}/tiles/15/29100/12900.png`)).mode & 0o777, 0o600);
  assert.equal((await stat(`${temp.path}/tiles/15`)).mode & 0o777, 0o700);
  assert.equal((await stat(`${temp.path}/tiles/15/29100`)).mode & 0o777, 0o700);
});
