import type { GeoPoint } from "./geo";

export type TravelMode = "foot" | "bicycle" | "car";

export interface RouteStep {
  readonly instruction: string;
  readonly distanceMeters: number;
  readonly durationSeconds: number;
}

export interface Route {
  readonly from: GeoPoint;
  readonly to: GeoPoint;
  readonly mode: TravelMode;
  readonly distanceMeters: number;
  readonly durationSeconds: number;
  readonly geometry: readonly GeoPoint[];
  readonly steps: readonly RouteStep[];
}

export interface Place {
  readonly name: string;
  readonly address: string;
  readonly point: GeoPoint;
}
