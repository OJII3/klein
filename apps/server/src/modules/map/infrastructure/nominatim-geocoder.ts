import { isRecord } from "@shared/kernel/type-guards";

import { parseGeoPoint } from "../domain/geo";
import type { Place } from "../domain/route";
import type { PlaceGeocoder } from "../ports/map-sources";

export const NOMINATIM_SEARCH_ENDPOINT = "https://nominatim.openstreetmap.org/search";
export const NOMINATIM_USER_AGENT = "Klein/0.1.0 (https://github.com/OJII3/klein)";

const DEFAULT_MIN_INTERVAL_MS = 1_000;

export interface NominatimGeocoderOptions {
  readonly endpoint?: string;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  readonly minIntervalMs?: number;
}

export class NominatimGeocoder implements PlaceGeocoder {
  private readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly minIntervalMs: number;
  private readonly cache = new Map<string, readonly Place[]>();
  private queue: Promise<void> = Promise.resolve();
  private lastRequestAt: number | undefined;

  constructor(options: NominatimGeocoderOptions = {}) {
    this.endpoint = options.endpoint ?? NOMINATIM_SEARCH_ENDPOINT;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? Date.now;
    this.sleep =
      options.sleep ??
      ((milliseconds) =>
        new Promise((resolveSleep) => {
          setTimeout(resolveSleep, milliseconds);
        }));
    this.minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
  }

  search(query: string): Promise<Place[]> {
    const normalized = query.trim();
    if (normalized.length === 0) {
      return Promise.reject(new Error("Destination must not be empty."));
    }
    const key = normalized.toLowerCase();
    const cached = this.cache.get(key);
    if (cached) return Promise.resolve([...cached]);

    const task = this.queue.then(async () => {
      const cachedAfterWait = this.cache.get(key);
      if (cachedAfterWait) return [...cachedAfterWait];
      await this.waitForRateLimit();
      const places = await this.request(normalized);
      this.cache.set(key, places);
      return [...places];
    });
    this.queue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  private async waitForRateLimit(): Promise<void> {
    if (this.lastRequestAt !== undefined) {
      const waitMs = this.minIntervalMs - (this.now() - this.lastRequestAt);
      if (waitMs > 0) await this.sleep(waitMs);
    }
    this.lastRequestAt = this.now();
  }

  private async request(query: string): Promise<Place[]> {
    const url = new URL(this.endpoint);
    url.searchParams.set("q", query);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("limit", "1");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("accept-language", "ja");

    let response: Response;
    try {
      response = await this.fetchImpl(url.toString(), {
        headers: { "user-agent": NOMINATIM_USER_AGENT, accept: "application/json" },
      });
    } catch (error) {
      throw new Error(
        "Geocoding service is unreachable. Check network access and retry the route map.",
        {
          cause: error,
        },
      );
    }
    if (!response.ok) {
      throw new Error(
        `Geocoding service returned HTTP ${response.status}. Wait a moment and retry the route map.`,
      );
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      throw new Error("Geocoding service returned invalid JSON. Retry the route map.", {
        cause: error,
      });
    }
    if (!Array.isArray(payload)) {
      throw new TypeError("Geocoding service returned an invalid response. Retry the route map.");
    }
    return payload.map((item) => parsePlace(item));
  }
}

function parsePlace(value: unknown): Place {
  if (!isRecord(value)) throw invalidGeocoderResponse();
  const latitude = parseCoordinateString(value.lat, "lat", -90, 90);
  const longitude = parseCoordinateString(value.lon, "lon", -180, 180);
  if (typeof value.display_name !== "string" || value.display_name.trim().length === 0) {
    throw invalidGeocoderResponse();
  }
  if (typeof value.name !== "string") throw invalidGeocoderResponse();
  const displayName = value.display_name.trim();
  const name = value.name.trim() || displayName.split(",")[0]?.trim() || displayName;
  return {
    name,
    address: displayName,
    point: parseGeoPoint({ latitude, longitude }),
  };
}

function parseCoordinateString(
  value: unknown,
  name: string,
  minimum: number,
  maximum: number,
): number {
  if (typeof value !== "string" || value.trim().length === 0) throw invalidGeocoderResponse();
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`Geocoding service returned an invalid ${name}. Retry the route map.`);
  }
  return parsed;
}

function invalidGeocoderResponse(): Error {
  return new Error("Geocoding service returned an invalid response. Retry the route map.");
}
