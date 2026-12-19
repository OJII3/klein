import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { Resvg } from "@resvg/resvg-js";

import { createTempDir } from "../../../testing/temp-dir";
import { OSM_USER_AGENT, OsmTileSource } from "./osm-tile-source";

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
  assert.equal(requests[0]?.userAgent, OSM_USER_AGENT);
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
