import { Resvg } from "@resvg/resvg-js";

import { distanceMeters, type GeoPoint } from "../domain/geo";
import type {
  MapMarker,
  RouteMapRenderer,
  RouteMapRenderRequest,
  TileCoordinate,
  TileSource,
} from "../ports/map-sources";

const TILE_SIZE = 256;
const MIN_ZOOM = 0;
const MAX_ZOOM = 18;
const MAX_TILES = 36;
const PADDING_X = 48;
const PADDING_TOP = 48;
const PADDING_BOTTOM = 112;
const MAX_MERCATOR_LATITUDE = 85.05112878;
const ATTRIBUTION = "© OpenStreetMap contributors";

export interface SvgMapRendererOptions {
  readonly tileSource: TileSource;
}

interface CanvasTile {
  readonly coordinate: TileCoordinate;
  readonly canvasX: number;
  readonly canvasY: number;
}

interface ProjectedBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export class SvgMapRenderer implements RouteMapRenderer {
  private readonly tileSource: TileSource;

  constructor(options: SvgMapRendererOptions) {
    this.tileSource = options.tileSource;
  }

  async render({
    path,
    markers,
    width,
    height,
    distanceMeters: reportedDistance,
    durationSeconds,
  }: RouteMapRenderRequest): Promise<Uint8Array> {
    if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
      throw new Error("Map image width and height must be positive integers.");
    }
    if (path.length === 0 && markers.length === 0) {
      throw new Error("Cannot render a route map without any points.");
    }
    const unwrappedPoints = unwrapPoints([...path, ...markers.map((marker) => marker.point)]);
    const unwrappedPath = unwrappedPoints.slice(0, path.length);
    const unwrappedMarkers = unwrappedPoints.slice(path.length);

    const zoom = selectZoom(unwrappedPoints, width, height);
    const worldSize = tileWorldSize(zoom);
    const bounds = projectBounds(unwrappedPoints, worldSize);
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;
    const targetX = width / 2;
    const targetY = PADDING_TOP + (height - PADDING_TOP - PADDING_BOTTOM) / 2;
    const worldLeft = centerX - targetX;
    const worldTop = centerY - targetY;

    const tiles = collectCanvasTiles(zoom, worldLeft, worldTop, width, height);
    const renderedTiles = await Promise.all(
      tiles.map(async (tile) => {
        try {
          return { tile, bytes: await this.tileSource.getTile(tile.coordinate) };
        } catch (error) {
          throw new Error(
            `Failed to load map tile ${tile.coordinate.z}/${tile.coordinate.x}/${tile.coordinate.y}: ${errorMessage(error)}`,
            { cause: error },
          );
        }
      }),
    );

    const toCanvas = (point: GeoPoint): { x: number; y: number } => ({
      x: mercatorX(point.longitude, worldSize) - worldLeft,
      y: mercatorY(point.latitude, worldSize) - worldTop,
    });

    const routePoints = unwrappedPath.map((point) => toCanvas(point));
    const routePath = routePoints
      .map(
        (point, index) => `${index === 0 ? "M" : "L"} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`,
      )
      .join(" ");
    const legend = buildLegend(reportedDistance ?? pathDistanceMeters(path), durationSeconds);
    const svg = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
      `<rect width="${width}" height="${height}" fill="#e5e7eb"/>`,
      ...renderedTiles.map(({ tile, bytes }) => {
        const href = `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
        return `<image x="${tile.canvasX.toFixed(1)}" y="${tile.canvasY.toFixed(1)}" width="${TILE_SIZE}" height="${TILE_SIZE}" href="${href}" preserveAspectRatio="none"/>`;
      }),
      routePath.length > 0
        ? `<path d="${routePath}" fill="none" stroke="#ffffff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>`
        : "",
      routePath.length > 0
        ? `<path d="${routePath}" fill="none" stroke="#1c6ee6" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`
        : "",
      ...markers.map((marker, index) => {
        const point = unwrappedMarkers[index];
        if (!point) throw new Error("Marker point is missing.");
        return markerSvg(marker, toCanvas(point));
      }),
      `<rect x="24" y="${height - 72}" width="${width - 48}" height="48" rx="10" fill="#ffffff" fill-opacity="0.92" stroke="#d1d5db"/>`,
      `<text x="40" y="${height - 42}" font-family="DejaVu Sans, sans-serif" font-size="16" fill="#111827">${escapeXml(legend)}</text>`,
      "</svg>",
    ].join("");

    const rendered = new Resvg(svg, {
      font: {
        loadSystemFonts: true,
        defaultFontFamily: "DejaVu Sans",
        sansSerifFamily: "DejaVu Sans",
      },
      fitTo: { mode: "original" },
    }).render();
    return new Uint8Array(rendered.asPng());
  }
}

function unwrapPoints(points: readonly GeoPoint[]): GeoPoint[] {
  const unwrapped: GeoPoint[] = [];
  let previousLongitude: number | undefined;
  for (const point of points) {
    let longitude = point.longitude;
    if (previousLongitude !== undefined) {
      while (longitude - previousLongitude > 180) longitude -= 360;
      while (longitude - previousLongitude < -180) longitude += 360;
    }
    previousLongitude = longitude;
    unwrapped.push({ latitude: point.latitude, longitude });
  }
  return unwrapped;
}

function selectZoom(points: readonly GeoPoint[], width: number, height: number): number {
  const availableWidth = width - PADDING_X * 2;
  const availableHeight = height - PADDING_TOP - PADDING_BOTTOM;
  for (let zoom = MAX_ZOOM; zoom >= MIN_ZOOM; zoom -= 1) {
    const bounds = projectBounds(points, tileWorldSize(zoom));
    if (
      bounds.maxX - bounds.minX <= availableWidth &&
      bounds.maxY - bounds.minY <= availableHeight
    ) {
      return zoom;
    }
  }
  return MIN_ZOOM;
}

function projectBounds(points: readonly GeoPoint[], worldSize: number): ProjectedBounds {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    const x = mercatorX(point.longitude, worldSize);
    const y = mercatorY(point.latitude, worldSize);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { minX, maxX, minY, maxY };
}

function collectCanvasTiles(
  zoom: number,
  worldLeft: number,
  worldTop: number,
  width: number,
  height: number,
): CanvasTile[] {
  const tileCount = 2 ** zoom;
  const maxTileIndex = tileCount - 1;
  const startX = Math.floor(worldLeft / TILE_SIZE);
  const endX = Math.floor((worldLeft + width - 1) / TILE_SIZE);
  const startY = Math.max(0, Math.floor(worldTop / TILE_SIZE));
  const endY = Math.min(maxTileIndex, Math.floor((worldTop + height - 1) / TILE_SIZE));
  const columns = endX - startX + 1;
  const rows = endY - startY + 1;
  if (columns > 0 && rows > 0 && columns * rows > MAX_TILES) {
    throw new Error(
      `Route map area requires ${columns * rows} tiles, above the ${MAX_TILES} tile limit.`,
    );
  }
  const tiles: CanvasTile[] = [];
  for (let rawX = startX; rawX <= endX; rawX += 1) {
    const x = ((rawX % tileCount) + tileCount) % tileCount;
    for (let y = startY; y <= endY; y += 1) {
      tiles.push({
        coordinate: { z: zoom, x, y },
        canvasX: rawX * TILE_SIZE - worldLeft,
        canvasY: y * TILE_SIZE - worldTop,
      });
    }
  }
  return tiles;
}

function tileWorldSize(zoom: number): number {
  return TILE_SIZE * 2 ** zoom;
}

function mercatorX(longitude: number, worldSize: number): number {
  return ((longitude + 180) / 360) * worldSize;
}

function mercatorY(latitude: number, worldSize: number): number {
  const clamped = Math.max(-MAX_MERCATOR_LATITUDE, Math.min(MAX_MERCATOR_LATITUDE, latitude));
  const radians = (clamped * Math.PI) / 180;
  const projection = Math.log(Math.tan(radians) + 1 / Math.cos(radians));
  return ((1 - projection / Math.PI) / 2) * worldSize;
}

function pathDistanceMeters(path: readonly GeoPoint[]): number {
  let total = 0;
  for (let index = 1; index < path.length; index += 1) {
    const previous = path[index - 1];
    const current = path[index];
    if (previous && current) total += distanceMeters(previous, current);
  }
  return total;
}

function buildLegend(distanceMetersValue: number, durationSeconds: number | undefined): string {
  const parts = [formatDistance(distanceMetersValue)];
  if (durationSeconds !== undefined) parts.push(formatDuration(durationSeconds));
  parts.push(ATTRIBUTION);
  return parts.join(" | ");
}

function formatDistance(meters: number): string {
  if (meters < 1_000) return `${Math.round(meters)} m`;
  return `${(meters / 1_000).toFixed(1)} km`;
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} sec`;
  const totalMinutes = Math.round(seconds / 60);
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
}

function markerSvg(marker: MapMarker, point: { x: number; y: number }): string {
  const fill = marker.kind === "start" ? "#16a34a" : "#dc2626";
  return `<circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="10" fill="${fill}" stroke="#ffffff" stroke-width="3"/>`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
