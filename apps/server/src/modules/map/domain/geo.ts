import { isRecord } from "@shared/kernel/type-guards";

export interface GeoPoint {
  readonly latitude: number;
  readonly longitude: number;
}

export class GeoPointValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeoPointValidationError";
  }
}

const EARTH_RADIUS_METERS = 6_371_000;

export function parseGeoPoint(value: unknown): GeoPoint {
  if (!isRecord(value)) {
    throw new GeoPointValidationError("Geo point must be an object with latitude and longitude.");
  }
  const latitude = requireCoordinate(value.latitude, "latitude", -90, 90);
  const longitude = requireCoordinate(value.longitude, "longitude", -180, 180);
  return { latitude, longitude };
}

export function distanceMeters(from: GeoPoint, to: GeoPoint): number {
  const fromLat = toRadians(from.latitude);
  const toLat = toRadians(to.latitude);
  const deltaLat = toRadians(to.latitude - from.latitude);
  const deltaLon = toRadians(to.longitude - from.longitude);
  const sinLat = Math.sin(deltaLat / 2);
  const sinLon = Math.sin(deltaLon / 2);
  const haversine = sinLat * sinLat + Math.cos(fromLat) * Math.cos(toLat) * sinLon * sinLon;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(haversine)));
}

function requireCoordinate(value: unknown, name: string, minimum: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new GeoPointValidationError(
      `${name} must be a finite number between ${minimum} and ${maximum}.`,
    );
  }
  return value;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}
