import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import type { LocationFix } from "@modules/location/domain/location-fix";
import type { LocationReader } from "@modules/location/ports/location-store";

const TRAIL_WINDOW_MS = 15 * 60 * 1_000;
const STALE_AFTER_SECONDS = 120;
const MAX_TRAIL_POINTS = 12;

export interface LocationToolOptions {
  readonly now?: () => number;
}

interface AgedLocationFix extends LocationFix {
  readonly ageSeconds: number;
}

type LocationToolDetails =
  | { readonly status: "empty"; readonly latest: null; readonly trail: readonly [] }
  | {
      readonly status: "ok" | "stale";
      readonly latest: AgedLocationFix;
      readonly trail: readonly AgedLocationFix[];
    };

const locationToolParameters = Type.Object({});

export function createLocationTools(reader: LocationReader, options: LocationToolOptions = {}) {
  const now = options.now ?? Date.now;
  return [
    defineTool<typeof locationToolParameters, LocationToolDetails>({
      name: "location_read",
      label: "Read Owner Location",
      description:
        "Read the owner's latest shared GPS location with age_seconds and a compact trail from the last 15 minutes. " +
        "Use when the owner asks where they are, what is nearby, or for live transit directions, or when a reply depends on their current position. " +
        "Check age_seconds before trusting the fix: if it is missing or older than 2 minutes, the result tells you to ask the owner to open the Klein Web UI location page on their phone and keep it open with sharing started. Do not guess their position.",
      parameters: locationToolParameters,
      exposure: "deferred",
      async execute(): Promise<{
        content: { type: "text"; text: string }[];
        details: LocationToolDetails;
      }> {
        const nowMs = now();
        const [latest, recent] = await Promise.all([
          reader.latest(),
          reader.recent({ since: new Date(nowMs - TRAIL_WINDOW_MS).toISOString() }),
        ]);
        if (!latest) {
          return {
            content: [
              {
                type: "text",
                text: "No location fix has been recorded yet. Ask the owner to open the Klein Web UI location page on their phone and tap Start sharing; the page must stay open in the foreground for location updates. Do not guess their location.",
              },
            ],
            details: { status: "empty" as const, latest: null, trail: [] },
          };
        }

        const latestAgeSeconds = ageSeconds(latest.receivedAt, nowMs);
        const stale = latestAgeSeconds > STALE_AFTER_SECONDS;
        const trail = downsample(recent, MAX_TRAIL_POINTS).map((fix) => addAge(fix, nowMs));
        const details = {
          status: stale ? ("stale" as const) : ("ok" as const),
          latest: { ...latest, ageSeconds: latestAgeSeconds },
          trail,
        };

        const lines = [
          `${stale ? "Latest fix: stale" : "Latest fix: fresh"} (age_seconds: ${latestAgeSeconds})`,
          `latitude: ${formatNumber(latest.latitude)}`,
          `longitude: ${formatNumber(latest.longitude)}`,
          ...(latest.accuracyMeters !== undefined
            ? [`accuracy_meters: ${formatNumber(latest.accuracyMeters)}`]
            : []),
          ...(latest.headingDegrees !== undefined
            ? [`heading_degrees: ${formatNumber(latest.headingDegrees)}`]
            : []),
          ...(latest.speedMetersPerSecond !== undefined
            ? [`speed_meters_per_second: ${formatNumber(latest.speedMetersPerSecond)}`]
            : []),
          `received_at: ${latest.receivedAt}`,
        ];
        if (stale) {
          lines.push(
            "Warning: this fix is older than 2 minutes and may not reflect the owner's current position. Ask the owner to open the Klein Web UI location page on their phone and keep it open with sharing started before giving directions.",
          );
        }
        if (trail.length > 0) {
          lines.push(
            `Recent trail (last 15 minutes, oldest first, ${trail.length} of ${recent.length} points):`,
            ...trail.map(
              (fix) =>
                `- age_seconds: ${fix.ageSeconds}; ${formatNumber(fix.latitude)}, ${formatNumber(fix.longitude)}; received_at: ${fix.receivedAt}${fix.accuracyMeters !== undefined ? `; accuracy_meters: ${formatNumber(fix.accuracyMeters)}` : ""}`,
            ),
          );
        } else {
          lines.push("No fixes recorded in the last 15 minutes.");
        }

        return {
          content: [{ type: "text", text: lines.join("\n") }],
          details,
        };
      },
    }),
  ];
}

function addAge(fix: LocationFix, nowMs: number): AgedLocationFix {
  return { ...fix, ageSeconds: ageSeconds(fix.receivedAt, nowMs) };
}

function ageSeconds(receivedAt: string, nowMs: number): number {
  return Math.max(0, Math.floor((nowMs - Date.parse(receivedAt)) / 1_000));
}

function downsample(fixes: readonly LocationFix[], maxPoints: number): readonly LocationFix[] {
  if (fixes.length <= maxPoints) return fixes;
  const step = (fixes.length - 1) / (maxPoints - 1);
  const sampled: LocationFix[] = [];
  for (let index = 0; index < maxPoints; index += 1) {
    const fix = fixes[Math.round(index * step)];
    if (fix && fix !== sampled.at(-1)) sampled.push(fix);
  }
  return sampled;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(6).replace(/\.?0+$/u, "");
}
