import { randomUUID } from "node:crypto";
import { chmod, link, mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { getErrorCode } from "@shared/kernel/type-guards";

import type {
  PlaceGeocoder,
  RouteMapRenderer,
  RouteMapRequest,
  RouteMapResult,
  RouteMapService,
  RoutePlanner,
} from "../ports/map-sources";

const MAP_WIDTH = 1200;
const MAP_HEIGHT = 800;
const MAX_ROUTE_IMAGES = 20;
const ROUTE_IMAGE_PATTERN = /^route-(\d+)(?:-[0-9a-f-]+)?\.png$/u;

export interface MapServiceOptions {
  readonly geocoder: PlaceGeocoder;
  readonly routePlanner: RoutePlanner;
  readonly renderer: RouteMapRenderer;
  readonly imageDirectory: string;
  readonly now?: () => number;
}

export class MapService implements RouteMapService {
  private readonly geocoder: PlaceGeocoder;
  private readonly routePlanner: RoutePlanner;
  private readonly renderer: RouteMapRenderer;
  private readonly imageDirectory: string;
  private readonly now: () => number;
  private lastTimestamp = 0;

  constructor(options: MapServiceOptions) {
    this.geocoder = options.geocoder;
    this.routePlanner = options.routePlanner;
    this.renderer = options.renderer;
    this.imageDirectory = resolve(options.imageDirectory);
    this.now = options.now ?? Date.now;
  }

  async createRouteMap({
    destination,
    origin,
    mode = "foot",
  }: RouteMapRequest): Promise<RouteMapResult> {
    const query = destination.trim();
    if (query.length === 0) {
      throw new Error("Destination must not be empty. Provide a place name or landmark.");
    }
    const places = await this.geocoder.search(query);
    const place = places[0];
    if (!place) {
      throw new Error(
        `No place found for "${query}". Ask for a more specific place name or nearby landmark and retry.`,
      );
    }
    const route = await this.routePlanner.plan({ from: origin, to: place.point, mode });
    const imageBytes = await this.renderer.render({
      path: route.geometry,
      markers: [
        { point: origin, kind: "start" },
        { point: place.point, kind: "end" },
      ],
      width: MAP_WIDTH,
      height: MAP_HEIGHT,
      distanceMeters: route.distanceMeters,
      durationSeconds: route.durationSeconds,
    });
    const timestamp = Math.max(this.now(), this.lastTimestamp + 1);
    this.lastTimestamp = timestamp;
    const imagePath = await writeRouteImage(this.imageDirectory, timestamp, imageBytes);
    await pruneRouteImages(this.imageDirectory);
    return {
      imagePath,
      imageBytes,
      route,
      destination: place,
      origin,
    };
  }
}

async function writeRouteImage(
  directory: string,
  timestamp: number,
  bytes: Uint8Array,
): Promise<string> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") await chmod(directory, 0o700);
  const temporaryPath = resolve(directory, `.route-${process.pid}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporaryPath, bytes, { mode: 0o600 });
    if (process.platform !== "win32") await chmod(temporaryPath, 0o600);
    for (;;) {
      const imagePath = resolve(directory, `route-${timestamp}-${randomUUID()}.png`);
      try {
        await link(temporaryPath, imagePath);
        return imagePath;
      } catch (error) {
        if (getErrorCode(error) === "EEXIST") continue;
        throw error;
      }
    }
  } finally {
    await unlink(temporaryPath).catch(() => undefined);
  }
}

async function pruneRouteImages(directory: string): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true });
  const images: { readonly path: string; readonly timestamp: number }[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const match = ROUTE_IMAGE_PATTERN.exec(entry.name);
    if (!match) continue;
    images.push({
      path: resolve(directory, entry.name),
      timestamp: Number(match[1]),
    });
  }
  images.sort(
    (left, right) => right.timestamp - left.timestamp || right.path.localeCompare(left.path),
  );
  await Promise.all(
    images.slice(MAX_ROUTE_IMAGES).map((image) => unlink(image.path).catch(() => undefined)),
  );
}
