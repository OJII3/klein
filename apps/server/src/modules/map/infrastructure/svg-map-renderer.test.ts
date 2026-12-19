import assert from "node:assert/strict";
import test from "node:test";
import { inflateSync } from "node:zlib";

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

interface DecodedImage {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
  readonly channels: number;
}

function decodePng(bytes: Uint8Array): DecodedImage {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const imageData: Uint8Array[] = [];
  while (offset < bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      colorType = bytes[offset + 17] ?? 0;
    } else if (type === "IDAT") {
      imageData.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (colorType !== 2 && colorType !== 6) {
    throw new Error(`Unsupported PNG color type ${colorType}`);
  }
  const channels = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(imageData));
  const stride = width * channels;
  const pixels = new Uint8Array(height * stride);
  let position = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[position] ?? 0;
    position += 1;
    const rowStart = y * stride;
    const previousStart = (y - 1) * stride;
    for (let x = 0; x < stride; x += 1) {
      const value = raw[position] ?? 0;
      position += 1;
      const left = x >= channels ? (pixels[rowStart + x - channels] ?? 0) : 0;
      const up = y > 0 ? (pixels[previousStart + x] ?? 0) : 0;
      const upLeft = y > 0 && x >= channels ? (pixels[previousStart + x - channels] ?? 0) : 0;
      let decoded = value;
      if (filter === 1) decoded = value + left;
      else if (filter === 2) decoded = value + up;
      else if (filter === 3) decoded = value + ((left + up) >> 1);
      else if (filter === 4) {
        const estimate = left + up - upLeft;
        const leftDistance = Math.abs(estimate - left);
        const upDistance = Math.abs(estimate - up);
        const upLeftDistance = Math.abs(estimate - upLeft);
        decoded =
          value +
          (leftDistance <= upDistance && leftDistance <= upLeftDistance
            ? left
            : upDistance <= upLeftDistance
              ? up
              : upLeft);
      }
      pixels[rowStart + x] = decoded & 0xff;
    }
  }
  return { width, height, pixels, channels };
}

function countColor(image: DecodedImage, color: readonly [number, number, number]): number {
  let count = 0;
  for (let index = 0; index < image.pixels.length; index += image.channels) {
    if (
      image.pixels[index] === color[0] &&
      image.pixels[index + 1] === color[1] &&
      image.pixels[index + 2] === color[2]
    ) {
      count += 1;
    }
  }
  return count;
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

test("keeps both route markers inside the canvas for a long route", async () => {
  const tileSource: TileSource = {
    async getTile() {
      return solidTile("#dde5ec");
    },
  };
  const renderer = new SvgMapRenderer({ tileSource });
  const start = { latitude: 35.6812, longitude: 139.7671 };
  const end = { latitude: 35.4437, longitude: 139.638 };
  const bytes = await renderer.render({
    path: [start, end],
    markers: [
      { point: start, kind: "start" },
      { point: end, kind: "end" },
    ],
    width: 1200,
    height: 800,
    distanceMeters: 28_000,
    durationSeconds: 1_800,
  });

  const image = decodePng(bytes);
  assert.ok(countColor(image, [0x16, 0xa3, 0x4a]) > 50, "start marker is visible");
  assert.ok(countColor(image, [0xdc, 0x26, 0x26]) > 50, "end marker is visible");
});

test("wraps tiles across the antimeridian without leaving gray canvas areas", async () => {
  const requested: { z: number; x: number; y: number }[] = [];
  const tileSource: TileSource = {
    async getTile(tile) {
      requested.push(tile);
      return solidTile("#dde5ec");
    },
  };
  const renderer = new SvgMapRenderer({ tileSource });
  const start = { latitude: -16.5, longitude: 179.99 };
  const end = { latitude: -16.5, longitude: -179.99 };
  const bytes = await renderer.render({
    path: [start, end],
    markers: [
      { point: start, kind: "start" },
      { point: end, kind: "end" },
    ],
    width: 1200,
    height: 800,
    distanceMeters: 2_200,
    durationSeconds: 600,
  });

  const image = decodePng(bytes);
  assert.equal(countColor(image, [0xe5, 0xe7, 0xeb]), 0);
  assert.ok(countColor(image, [0xdd, 0xe5, 0xec]) > 500_000);
  assert.ok(requested.some((tile) => tile.x === 0));
  assert.ok(
    requested.every(
      (tile) => tile.x >= 0 && tile.x < 2 ** tile.z && tile.y >= 0 && tile.y < 2 ** tile.z,
    ),
  );
});
