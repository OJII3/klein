import { isRecord } from "@shared/kernel/type-guards";

import { parseGeoPoint, type GeoPoint } from "../domain/geo";
import type { Route, RouteStep, TravelMode } from "../domain/route";
import type { RoutePlanRequest, RoutePlanner } from "../ports/map-sources";
import { MAP_PROVIDER_USER_AGENT } from "./provider-user-agent";

export const VALHALLA_ROUTE_ENDPOINT = "https://valhalla1.openstreetmap.de/route";

const DEFAULT_TIMEOUT_MS = 18_000;
const DEFAULT_MIN_INTERVAL_MS = 1_000;

export interface ValhallaRoutePlannerOptions {
  readonly endpoint?: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly now?: () => number;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  readonly minIntervalMs?: number;
}

export class ValhallaRoutePlanner implements RoutePlanner {
  private readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly minIntervalMs: number;
  private queue: Promise<void> = Promise.resolve();
  private lastRequestAt: number | undefined;

  constructor(options: ValhallaRoutePlannerOptions = {}) {
    this.endpoint = options.endpoint ?? VALHALLA_ROUTE_ENDPOINT;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.now = options.now ?? Date.now;
    this.sleep =
      options.sleep ??
      ((milliseconds) =>
        new Promise((resolveSleep) => {
          setTimeout(resolveSleep, milliseconds);
        }));
    this.minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
  }

  plan(input: RoutePlanRequest): Promise<Route> {
    const task = this.queue.then(async () => {
      await this.waitForRateLimit();
      return this.request(input);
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

  private async request({ from, to, mode }: RoutePlanRequest): Promise<Route> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "user-agent": MAP_PROVIDER_USER_AGENT,
        },
        body: JSON.stringify({
          locations: [
            { lat: from.latitude, lon: from.longitude },
            { lat: to.latitude, lon: to.longitude },
          ],
          costing: costingForMode(mode),
          units: "kilometers",
          language: "ja-JP",
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new Error("Routing service is unreachable. Wait a moment and retry the route map.", {
        cause: error,
      });
    }
    if (!response.ok) {
      if (response.status === 400 || response.status === 404) {
        throw new Error(
          `No route was found in ${mode} mode (routing service returned HTTP ${response.status}). Try a nearby landmark or another travel mode.`,
        );
      }
      throw new Error(
        `Routing service returned HTTP ${response.status}. Wait a moment and retry the route map.`,
      );
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      throw new Error("Routing service returned invalid JSON. Retry the route map.", {
        cause: error,
      });
    }
    return parseRouteResponse(payload, from, to, mode);
  }
}

const COSTING_BY_MODE = {
  foot: "pedestrian",
  bicycle: "bicycle",
  car: "auto",
} as const satisfies Record<TravelMode, "pedestrian" | "bicycle" | "auto">;

function costingForMode(mode: TravelMode): "pedestrian" | "bicycle" | "auto" {
  return COSTING_BY_MODE[mode];
}

function parseRouteResponse(
  payload: unknown,
  from: GeoPoint,
  to: GeoPoint,
  mode: TravelMode,
): Route {
  if (!isRecord(payload) || !isRecord(payload.trip)) throw invalidRouteResponse();
  const { legs } = payload.trip;
  if (!Array.isArray(legs) || legs.length === 0) throw invalidRouteResponse();

  const geometry: GeoPoint[] = [];
  const steps: RouteStep[] = [];
  let totalLengthKm = 0;
  let totalTimeSeconds = 0;

  for (const leg of legs) {
    if (!isRecord(leg) || typeof leg.shape !== "string" || leg.shape.length === 0) {
      throw invalidRouteResponse();
    }
    const legGeometry = decodePolyline6(leg.shape);
    for (const point of legGeometry) {
      const previous = geometry.at(-1);
      if (
        previous &&
        previous.latitude === point.latitude &&
        previous.longitude === point.longitude
      ) {
        continue;
      }
      geometry.push(point);
    }
    if (!Array.isArray(leg.maneuvers)) throw invalidRouteResponse();
    for (const maneuver of leg.maneuvers) {
      if (!isRecord(maneuver)) throw invalidRouteResponse();
      if (typeof maneuver.instruction !== "string") throw invalidRouteResponse();
      const lengthKm = requireNonNegativeNumber(maneuver.length);
      const timeSeconds = requireNonNegativeNumber(maneuver.time);
      totalLengthKm += lengthKm;
      totalTimeSeconds += timeSeconds;
      steps.push({
        instruction: maneuver.instruction,
        distanceMeters: lengthKm * 1_000,
        durationSeconds: timeSeconds,
      });
    }
  }

  if (geometry.length < 2 || steps.length === 0) throw invalidRouteResponse();
  return {
    from,
    to,
    mode,
    distanceMeters: totalLengthKm * 1_000,
    durationSeconds: totalTimeSeconds,
    geometry,
    steps,
  };
}

function invalidRouteResponse(): Error {
  return new Error(
    "Routing service returned an invalid route response. Wait a moment and retry the route map.",
  );
}

function requireNonNegativeNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw invalidRouteResponse();
  }
  return value;
}

function decodePolyline6(encoded: string): GeoPoint[] {
  const points: GeoPoint[] = [];
  let index = 0;
  let latitude = 0;
  let longitude = 0;
  while (index < encoded.length) {
    const [latitudeDelta, nextAfterLat] = decodePolylineValue(encoded, index);
    const [longitudeDelta, nextAfterLon] = decodePolylineValue(encoded, nextAfterLat);
    index = nextAfterLon;
    latitude += latitudeDelta;
    longitude += longitudeDelta;
    try {
      points.push(parseGeoPoint({ latitude: latitude / 1e6, longitude: longitude / 1e6 }));
    } catch (error) {
      throw new Error(
        "Routing service returned an invalid route shape. Wait a moment and retry the route map.",
        { cause: error },
      );
    }
  }
  return points;
}

function decodePolylineValue(encoded: string, startIndex: number): [number, number] {
  let index = startIndex;
  let result = 0;
  let shift = 0;
  let byte = 0;
  do {
    if (index >= encoded.length) throw invalidRouteResponse();
    byte = encoded.charCodeAt(index) - 63;
    if (byte < 0 || byte > 63) throw invalidRouteResponse();
    index += 1;
    result |= (byte & 0x1f) << shift;
    shift += 5;
    if (shift > 35) throw invalidRouteResponse();
  } while (byte >= 0x20);
  return [result & 1 ? ~(result >> 1) : result >> 1, index];
}
