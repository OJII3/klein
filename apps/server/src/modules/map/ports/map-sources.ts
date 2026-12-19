import type { GeoPoint } from "../domain/geo";
import type { Place, Route, TravelMode } from "../domain/route";

export interface TileCoordinate {
  readonly z: number;
  readonly x: number;
  readonly y: number;
}

export interface TileSource {
  getTile(tile: TileCoordinate): Promise<Uint8Array>;
}

export interface RoutePlanRequest {
  readonly from: GeoPoint;
  readonly to: GeoPoint;
  readonly mode: TravelMode;
}

export interface RoutePlanner {
  plan(input: RoutePlanRequest): Promise<Route>;
}

export interface PlaceGeocoder {
  search(query: string): Promise<Place[]>;
}

export interface MapMarker {
  readonly point: GeoPoint;
  readonly kind: "start" | "end";
}

export interface RouteMapRenderRequest {
  readonly path: readonly GeoPoint[];
  readonly markers: readonly MapMarker[];
  readonly width: number;
  readonly height: number;
  readonly distanceMeters?: number;
  readonly durationSeconds?: number;
}

export interface RouteMapRenderer {
  render(input: RouteMapRenderRequest): Promise<Uint8Array>;
}

export interface RouteMapRequest {
  readonly destination: string;
  readonly origin: GeoPoint;
  readonly mode?: TravelMode;
}

export interface RouteMapResult {
  readonly imagePath: string;
  readonly imageBytes: Uint8Array;
  readonly route: Route;
  readonly destination: Place;
  readonly origin: GeoPoint;
}

export interface RouteMapService {
  createRouteMap(input: RouteMapRequest): Promise<RouteMapResult>;
}
