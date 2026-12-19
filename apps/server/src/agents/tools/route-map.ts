import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import type { GeoPoint } from "@modules/map/domain/geo";
import type { Place, RouteStep, TravelMode } from "@modules/map/domain/route";
import type { RouteMapService } from "@modules/map/ports/map-sources";
import type { LocationReader } from "@modules/location/ports/location-store";

const STALE_AFTER_SECONDS = 120;
const CAPTION_ATTRIBUTION =
  "Map data © OpenStreetMap contributors (https://www.openstreetmap.org/copyright, https://www.openstreetmap.org/fixthemap)";

export interface RouteMapToolOptions {
  readonly now?: () => number;
}

type OriginWithAge = GeoPoint & { readonly ageSeconds: number };

type RouteMapToolDetails =
  | {
      readonly status: "empty";
      readonly destination: string;
      readonly mode: TravelMode;
    }
  | {
      readonly status: "stale";
      readonly destination: string;
      readonly mode: TravelMode;
      readonly ageSeconds?: number;
    }
  | {
      readonly status: "ok";
      readonly imagePath: string;
      readonly distanceMeters: number;
      readonly durationSeconds: number;
      readonly mode: TravelMode;
      readonly origin: OriginWithAge;
      readonly destination: Place;
      readonly steps: readonly RouteStep[];
    };

const routeMapParameters = Type.Object({
  destination: Type.String({
    minLength: 1,
    maxLength: 200,
    description: "Destination place name or landmark to route to.",
  }),
  mode: Type.Optional(
    Type.Union([Type.Literal("foot"), Type.Literal("bicycle"), Type.Literal("car")]),
  ),
});

export function createRouteMapTools(
  reader: LocationReader,
  map: RouteMapService,
  options: RouteMapToolOptions = {},
) {
  const now = options.now ?? Date.now;
  return [
    defineTool<typeof routeMapParameters, RouteMapToolDetails>({
      name: "route_map",
      label: "Create Route Map",
      description:
        "Create a walking, bicycle, or car route map PNG from the owner's latest shared GPS location to a destination. " +
        "Use when the owner asks for a route or map to a place; mode defaults to foot. " +
        "Returns a local image path to send by calling discord_send_image with source set to the returned image path. " +
        "Requires a location fix within 2 minutes; if the position is missing or stale, the result tells you to ask the owner to open the Klein Web UI /location page on their phone, tap Start sharing, and keep it open. Do not guess the owner's position.",
      parameters: routeMapParameters,
      exposure: "deferred",
      async execute(
        _toolCallId,
        params,
      ): Promise<{
        content: { type: "text"; text: string }[];
        details: RouteMapToolDetails;
      }> {
        const destination = params.destination.trim();
        const mode: TravelMode = params.mode ?? "foot";
        const latest = await reader.latest();
        if (!latest) {
          return {
            content: [
              {
                type: "text",
                text: "No location fix has been recorded yet, so no route map was created. Ask the owner to open the Klein Web UI /location page on their phone, tap Start sharing, and keep the page open in the foreground. Do not guess their position.",
              },
            ],
            details: { status: "empty", destination, mode },
          };
        }

        const latestAgeSeconds = ageSeconds(latest.receivedAt, now());
        if (latestAgeSeconds === undefined || latestAgeSeconds > STALE_AFTER_SECONDS) {
          const staleReason =
            latestAgeSeconds === undefined
              ? "The latest location fix is stale because its timestamp is invalid"
              : `The latest location fix is stale (age_seconds: ${latestAgeSeconds})`;
          return {
            content: [
              {
                type: "text",
                text: `${staleReason}, so no route map was created. Ask the owner to open the Klein Web UI /location page on their phone, tap Start sharing, and keep the page open in the foreground before creating a route map. Do not guess their position.`,
              },
            ],
            details: {
              status: "stale",
              destination,
              mode,
              ...(latestAgeSeconds === undefined ? {} : { ageSeconds: latestAgeSeconds }),
            },
          };
        }

        const origin: GeoPoint = {
          latitude: latest.latitude,
          longitude: latest.longitude,
        };
        const result = await map.createRouteMap({ destination, origin, mode });
        const { route } = result;
        const lines = [
          "Route map created.",
          `image_path: ${result.imagePath}`,
          `mode: ${route.mode}`,
          `distance: ${formatDistance(route.distanceMeters)} (${Math.round(route.distanceMeters)} m)`,
          `duration: ${formatDuration(route.durationSeconds)} (${Math.round(route.durationSeconds)} s)`,
          `origin: ${formatCoordinate(origin.latitude)}, ${formatCoordinate(origin.longitude)} (age_seconds: ${latestAgeSeconds})`,
          `destination: ${result.destination.name}`,
          `address: ${result.destination.address}`,
          `destination_coords: ${formatCoordinate(result.destination.point.latitude)}, ${formatCoordinate(result.destination.point.longitude)}`,
          `steps (${route.steps.length}):`,
          ...route.steps.map(
            (step, index) =>
              `${index + 1}. ${step.instruction} (${formatDistance(step.distanceMeters)}, ${formatDuration(step.durationSeconds)})`,
          ),
          `Next: call discord_send_image with source = ${result.imagePath} and a short caption that includes: ${CAPTION_ATTRIBUTION}`,
        ];

        return {
          content: [{ type: "text", text: lines.join("\n") }],
          details: {
            status: "ok",
            imagePath: result.imagePath,
            distanceMeters: route.distanceMeters,
            durationSeconds: route.durationSeconds,
            mode: route.mode,
            origin: { ...origin, ageSeconds: latestAgeSeconds },
            destination: result.destination,
            steps: route.steps,
          },
        };
      },
    }),
  ];
}

function ageSeconds(receivedAt: string, nowMs: number): number | undefined {
  const receivedAtMs = Date.parse(receivedAt);
  if (!Number.isFinite(receivedAtMs)) return undefined;
  return Math.max(0, Math.floor((nowMs - receivedAtMs) / 1_000));
}

function formatCoordinate(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(6).replace(/\.?0+$/u, "");
}

function formatDistance(meters: number): string {
  if (meters < 1_000) return `${Math.round(meters)} m`;
  return `${(meters / 1_000).toFixed(1)} km`;
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const totalMinutes = Math.round(seconds / 60);
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
}
