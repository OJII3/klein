import { isRecord } from "@shared/kernel/type-guards";

export const LOCATION_TRAIL_WINDOW_MS = 2 * 60 * 60 * 1_000;
export const LOCATION_TRAIL_MAX_FIXES = 1_000;

export interface LocationFixInput {
  readonly latitude: number;
  readonly longitude: number;
  readonly accuracyMeters?: number;
  readonly headingDegrees?: number;
  readonly speedMetersPerSecond?: number;
}

export interface LocationFix extends LocationFixInput {
  readonly receivedAt: string;
}

export class LocationFixValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocationFixValidationError";
  }
}

export function parseLocationFixInput(value: unknown): LocationFixInput {
  if (!isRecord(value)) {
    throw new LocationFixValidationError("Location input must be a JSON object.");
  }
  const latitude = requireNumberInRange(value.latitude, "latitude", -90, 90);
  const longitude = requireNumberInRange(value.longitude, "longitude", -180, 180);
  const accuracyMeters = optionalNumberAtLeast(value.accuracyMeters, "accuracyMeters", 0);
  const headingDegrees = optionalNumberInRange(value.headingDegrees, "headingDegrees", 0, 360);
  const speedMetersPerSecond = optionalNumberAtLeast(
    value.speedMetersPerSecond,
    "speedMetersPerSecond",
    0,
  );
  return {
    latitude,
    longitude,
    ...(accuracyMeters !== undefined ? { accuracyMeters } : {}),
    ...(headingDegrees !== undefined ? { headingDegrees } : {}),
    ...(speedMetersPerSecond !== undefined ? { speedMetersPerSecond } : {}),
  };
}

export function parseLocationFix(value: unknown): LocationFix {
  const input = parseLocationFixInput(value);
  if (!isRecord(value) || typeof value.receivedAt !== "string") {
    throw new LocationFixValidationError("receivedAt must be an ISO timestamp string.");
  }
  if (!Number.isFinite(Date.parse(value.receivedAt))) {
    throw new LocationFixValidationError("receivedAt must be an ISO timestamp string.");
  }
  return { ...input, receivedAt: value.receivedAt };
}

function requireNumberInRange(
  value: unknown,
  name: string,
  minimum: number,
  maximum: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new LocationFixValidationError(
      `${name} must be a finite number between ${minimum} and ${maximum}.`,
    );
  }
  return value;
}

function optionalNumberInRange(
  value: unknown,
  name: string,
  minimum: number,
  maximum: number,
): number | undefined {
  if (value === undefined) return undefined;
  return requireNumberInRange(value, name, minimum, maximum);
}

function optionalNumberAtLeast(value: unknown, name: string, minimum: number): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum) {
    throw new LocationFixValidationError(`${name} must be a finite number at least ${minimum}.`);
  }
  return value;
}
