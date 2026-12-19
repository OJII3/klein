import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { isFileNotFound } from "@shared/kernel/type-guards";

import type { TileCoordinate, TileSource } from "../ports/map-sources";
import { MAP_PROVIDER_USER_AGENT } from "./provider-user-agent";

export const OSM_TILE_ENDPOINT = "https://tile.openstreetmap.org";

const DEFAULT_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_IN_FLIGHT = 2;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const TILE_SIZE = 256;

declare const Bun: {
  readonly Image: new (data: Uint8Array) => {
    bytes(): Promise<Uint8Array>;
    readonly width: number;
    readonly height: number;
  };
};

export interface OsmTileSourceOptions {
  readonly cacheDirectory: string;
  readonly endpoint?: string;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly cacheTtlMs?: number;
  readonly timeoutMs?: number;
  readonly maxInFlight?: number;
}

export class OsmTileSource implements TileSource {
  private readonly cacheDirectory: string;
  private readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly cacheTtlMs: number;
  private readonly timeoutMs: number;
  private readonly maxInFlight: number;
  private active = 0;
  private readonly waiters: (() => void)[] = [];
  private readonly inFlight = new Map<string, Promise<Uint8Array>>();

  constructor(options: OsmTileSourceOptions) {
    this.cacheDirectory = resolve(options.cacheDirectory);
    this.endpoint = (options.endpoint ?? OSM_TILE_ENDPOINT).replace(/\/+$/u, "");
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? Date.now;
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxInFlight = options.maxInFlight ?? DEFAULT_MAX_IN_FLIGHT;
  }

  async getTile(tile: TileCoordinate): Promise<Uint8Array> {
    validateTileCoordinate(tile);
    const path = this.tilePath(tile);
    const existing = this.inFlight.get(path);
    if (existing) return existing;
    const pending = this.loadTile(tile, path).finally(() => {
      this.inFlight.delete(path);
    });
    this.inFlight.set(path, pending);
    return pending;
  }

  private async loadTile(tile: TileCoordinate, path: string): Promise<Uint8Array> {
    const cached = await this.readCachedTile(path);
    if (cached) return cached;
    return this.runLimited(async () => {
      const refreshed = await this.readCachedTile(path);
      if (refreshed) return refreshed;
      const bytes = await this.fetchTile(tile);
      await this.writeCachedTile(path, bytes);
      return bytes;
    });
  }

  private tilePath(tile: TileCoordinate): string {
    return resolve(this.cacheDirectory, String(tile.z), String(tile.x), `${tile.y}.png`);
  }

  private async readCachedTile(path: string): Promise<Uint8Array | undefined> {
    let metadata: Awaited<ReturnType<typeof stat>>;
    try {
      metadata = await stat(path);
    } catch (error) {
      if (isFileNotFound(error)) return undefined;
      throw error;
    }
    if (this.now() - metadata.mtimeMs > this.cacheTtlMs) return undefined;
    const bytes = new Uint8Array(await readFile(path));
    if (!hasPngMagic(bytes) || !(await isDecodableTile(bytes))) return undefined;
    return bytes;
  }

  private async fetchTile(tile: TileCoordinate): Promise<Uint8Array> {
    const url = `${this.endpoint}/${tile.z}/${tile.x}/${tile.y}.png`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        headers: { "user-agent": MAP_PROVIDER_USER_AGENT },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new Error(
        `Could not reach the OpenStreetMap tile server for tile ${tile.z}/${tile.x}/${tile.y}. Retry the route map request.`,
        { cause: error },
      );
    }
    if (!response.ok) {
      throw new Error(
        `OpenStreetMap tile server returned HTTP ${response.status} for tile ${tile.z}/${tile.x}/${tile.y}. Retry the route map request later.`,
      );
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!hasPngMagic(bytes)) {
      throw new Error(
        `OpenStreetMap tile server returned invalid PNG data for tile ${tile.z}/${tile.x}/${tile.y}. Retry the route map request.`,
      );
    }
    return bytes;
  }

  private async writeCachedTile(path: string, bytes: Uint8Array): Promise<void> {
    const directory = dirname(path);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") await chmod(directory, 0o700);
    const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporaryPath, bytes, { mode: 0o600 });
      await rename(temporaryPath, path);
      if (process.platform !== "win32") await chmod(path, 0o600);
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
  }

  private async runLimited<T>(operation: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await operation();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.active < this.maxInFlight) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolveWaiter) => {
      this.waiters.push(() => {
        this.active += 1;
        resolveWaiter();
      });
    });
  }

  private release(): void {
    this.active -= 1;
    const next = this.waiters.shift();
    if (next) next();
  }
}

function validateTileCoordinate(tile: TileCoordinate): void {
  if (!Number.isInteger(tile.z) || tile.z < 0 || tile.z > 22) {
    throw new Error(`Invalid tile zoom level: ${tile.z}.`);
  }
  const maxIndex = 2 ** tile.z - 1;
  if (!Number.isInteger(tile.x) || tile.x < 0 || tile.x > maxIndex) {
    throw new Error(`Invalid tile x coordinate: ${tile.x} at zoom ${tile.z}.`);
  }
  if (!Number.isInteger(tile.y) || tile.y < 0 || tile.y > maxIndex) {
    throw new Error(`Invalid tile y coordinate: ${tile.y} at zoom ${tile.z}.`);
  }
}

function hasPngMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PNG_MAGIC.length) return false;
  return PNG_MAGIC.every((value, index) => bytes[index] === value);
}

async function isDecodableTile(bytes: Uint8Array): Promise<boolean> {
  try {
    const image = new Bun.Image(bytes);
    await image.bytes();
    return image.width === TILE_SIZE && image.height === TILE_SIZE;
  } catch {
    return false;
  }
}
