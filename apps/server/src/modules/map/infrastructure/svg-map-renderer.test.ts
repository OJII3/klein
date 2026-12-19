import assert from "node:assert/strict";
import test from "node:test";

import { Resvg } from "@resvg/resvg-js";

import type { TileSource } from "../ports/map-sources";
import { SvgMapRenderer } from "./svg-map-renderer";

declare const Bun: {
  readonly Image: new (data: Uint8Array) => {
    metadata(): Promise<{ readonly width: number; readonly height: number }>;
  };
};

function solidTile(color: string): Uint8Array {
  return new Uint8Array(
    new Resvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="${color}"/></svg>`,
    )
      .render()
      .asPng(),
  );
}

test("renders a valid 1200x800 PNG from tiles and route geometry", async () => {
  const tiles: { z: number; x: number; y: number }[] = [];
  const tileSource: TileSource = {
    async getTile(tile) {
      tiles.push(tile);
      return solidTile("#dde5ec");
    },
  };
  const renderer = new SvgMapRenderer({ tileSource });
  const bytes = await renderer.render({
    path: [
      { latitude: 35.65932, longitude: 139.7454623 },
      { latitude: 35.67, longitude: 139.755 },
      { latitude: 35.6812, longitude: 139.7671 },
    ],
    markers: [
      { point: { latitude: 35.65932, longitude: 139.7454623 }, kind: "start" },
      { point: { latitude: 35.6812, longitude: 139.7671 }, kind: "end" },
    ],
    width: 1200,
    height: 800,
    distanceMeters: 3_000,
    durationSeconds: 2_400,
  });

  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const metadata = await new Bun.Image(bytes).metadata();
  assert.equal(metadata.width, 1200);
  assert.equal(metadata.height, 800);
  assert.ok(tiles.length > 0 && tiles.length <= 36, `tile count ${tiles.length}`);
  assert.ok(tiles.every((tile) => tile.z >= 13 && tile.z <= 18));
});

test("fails the render with the failing tile when a tile cannot be loaded", async () => {
  const tileSource: TileSource = {
    async getTile() {
      throw new Error("HTTP 500");
    },
  };
  const renderer = new SvgMapRenderer({ tileSource });
  await assert.rejects(
    () =>
      renderer.render({
        path: [
          { latitude: 35.65932, longitude: 139.7454623 },
          { latitude: 35.6812, longitude: 139.7671 },
        ],
        markers: [
          { point: { latitude: 35.65932, longitude: 139.7454623 }, kind: "start" },
          { point: { latitude: 35.6812, longitude: 139.7671 }, kind: "end" },
        ],
        width: 1200,
        height: 800,
      }),
    /Failed to load map tile \d+\/\d+\/\d+: HTTP 500/u,
  );
});
