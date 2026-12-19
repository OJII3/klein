import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import {
  getLocationTrail,
  recordLocationFix,
  type LocationFix,
  type LocationFixInput,
} from "../../api";
import { Stat, StatStrip } from "../../components/stats";
import { ViewHeader } from "../../components/view-header";
import { formatClockSeconds } from "../../lib/format";
import { LocationMap } from "./location-map";

const MIN_SEND_INTERVAL_MS = 10_000;
const MIN_MOVE_METERS = 20;
const EARTH_RADIUS_METERS = 6_371_000;

interface SentPosition {
  readonly at: number;
  readonly latitude: number;
  readonly longitude: number;
}

export function LocationView() {
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [trailError, setTrailError] = useState<string | null>(null);
  const [fixes, setFixes] = useState<LocationFix[]>([]);
  const watchIdRef = useRef<number | null>(null);
  const lastSentRef = useRef<SentPosition | null>(null);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);

  const sendPosition = useCallback(async (position: GeolocationPosition) => {
    const now = Date.now();
    const latitude = position.coords.latitude;
    const longitude = position.coords.longitude;
    const previous = lastSentRef.current;
    if (
      previous &&
      now - previous.at < MIN_SEND_INTERVAL_MS &&
      distanceMeters(previous, { latitude, longitude }) <= MIN_MOVE_METERS
    ) {
      return;
    }
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const input: LocationFixInput = {
      latitude,
      longitude,
      ...(Number.isFinite(position.coords.accuracy)
        ? { accuracyMeters: position.coords.accuracy }
        : {}),
      ...(position.coords.heading !== null && Number.isFinite(position.coords.heading)
        ? { headingDegrees: position.coords.heading }
        : {}),
      ...(position.coords.speed !== null && Number.isFinite(position.coords.speed)
        ? { speedMetersPerSecond: position.coords.speed }
        : {}),
    };
    try {
      const fix = await recordLocationFix(input);
      if (!mountedRef.current) return;
      lastSentRef.current = { at: now, latitude, longitude };
      setFixes((current) => mergeFixes(current, [fix]));
      setError(null);
    } catch (sendError) {
      if (!mountedRef.current) return;
      setError(
        sendError instanceof Error
          ? `Failed to send location: ${sendError.message}`
          : "Failed to send location.",
      );
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  const stop = useCallback(() => {
    if (watchIdRef.current !== null) {
      window.navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setSharing(false);
  }, []);

  const start = useCallback(() => {
    setError(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setError("Geolocation is not supported in this browser.");
      return;
    }
    if (watchIdRef.current !== null) return;
    lastSentRef.current = null;
    setSharing(true);
    try {
      watchIdRef.current = navigator.geolocation.watchPosition(
        (position) => {
          void sendPosition(position);
        },
        (geolocationError) => {
          if (!mountedRef.current) return;
          if (geolocationError.code === 1) {
            setError(
              "Location permission was denied. Allow location access for this site in your browser settings, then tap Start sharing again.",
            );
          } else if (geolocationError.code === 2) {
            setError(
              "Your position is currently unavailable. Check that location services are enabled and try again.",
            );
          } else if (geolocationError.code === 3) {
            setError(
              "Getting your position timed out. Keep this page open and tap Start sharing again.",
            );
          } else {
            setError("Could not get your location.");
          }
          stop();
        },
        { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 },
      );
    } catch (watchError) {
      setError(
        watchError instanceof Error
          ? `Could not start location sharing: ${watchError.message}`
          : "Could not start location sharing.",
      );
      setSharing(false);
    }
  }, [sendPosition, stop]);

  useEffect(() => {
    mountedRef.current = true;
    const loadTrail = async () => {
      try {
        const trail = await getLocationTrail();
        if (!mountedRef.current) return;
        setFixes((current) => mergeFixes(current, trail));
        setTrailError(null);
      } catch (loadError) {
        if (!mountedRef.current) return;
        setTrailError(
          loadError instanceof Error
            ? `Failed to load location trail: ${loadError.message}`
            : "Failed to load location trail.",
        );
      }
    };
    void loadTrail();
    return () => {
      mountedRef.current = false;
      if (watchIdRef.current !== null) {
        window.navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, []);

  const latestFix = fixes.length > 0 ? fixes[fixes.length - 1] : null;

  return (
    <section className="flex flex-col gap-4" aria-labelledby="location-heading">
      <ViewHeader headingId="location-heading" title="Location">
        <StatStrip>
          <Stat
            label="Sharing"
            tone={sharing ? "text-green-strong" : "text-ink-faint"}
            value={sharing ? "On" : "Off"}
          />
          <Stat
            label="Last sent"
            value={latestFix ? formatClockSeconds(latestFix.receivedAt) : "—"}
          />
          <Stat
            label="Accuracy"
            value={
              latestFix?.accuracyMeters !== undefined
                ? `${Math.round(latestFix.accuracyMeters)} m`
                : "—"
            }
          />
        </StatStrip>
      </ViewHeader>

      {error && (
        <div className="alert alert-error alert-soft" role="alert">
          <span className="flex-1 text-sm">{error}</span>
        </div>
      )}

      {trailError && (
        <div className="alert alert-warning alert-soft" role="alert">
          <span className="flex-1 text-sm">{trailError}</span>
        </div>
      )}

      {fixes.length > 0 ? (
        <LocationMap fixes={fixes} />
      ) : (
        <div className="card border border-base-300 bg-base-100">
          <div className="card-body p-4 sm:p-5">
            <p className="text-sm text-ink-soft">
              No location shared yet. Tap Start sharing to send your position.
            </p>
          </div>
        </div>
      )}

      <div className="card border border-base-300 bg-base-100">
        <div className="card-body gap-4 p-4 sm:p-5">
          <div className="flex flex-col gap-2 sm:flex-row">
            <button className="btn btn-primary" disabled={sharing} onClick={start} type="button">
              Start sharing
            </button>
            <button className="btn" disabled={!sharing} onClick={stop} type="button">
              Stop sharing
            </button>
          </div>
          <p className="text-sm text-ink-soft">
            While sharing, this page sends your GPS position to Klein at most every 10 seconds, and
            immediately when you move more than 20 meters.
          </p>
          <div className="alert alert-warning alert-soft items-start" role="note">
            <span className="text-sm">
              Keep this tab open while sharing. Phones, especially iOS, suspend background tabs and
              stop location updates when you switch apps or lock the screen.
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

function distanceMeters(
  left: { readonly latitude: number; readonly longitude: number },
  right: { readonly latitude: number; readonly longitude: number },
): number {
  const leftLat = toRadians(left.latitude);
  const rightLat = toRadians(right.latitude);
  const deltaLat = rightLat - leftLat;
  const deltaLongitude = toRadians(right.longitude - left.longitude);
  const haversine =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(leftLat) * Math.cos(rightLat) * Math.sin(deltaLongitude / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(haversine)));
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function mergeFixes(
  current: readonly LocationFix[],
  incoming: readonly LocationFix[],
): LocationFix[] {
  const byReceivedAt = new Map(current.map((fix) => [fix.receivedAt, fix]));
  for (const fix of incoming) {
    if (!byReceivedAt.has(fix.receivedAt)) byReceivedAt.set(fix.receivedAt, fix);
  }
  return [...byReceivedAt.values()].toSorted(
    (left, right) => Date.parse(left.receivedAt) - Date.parse(right.receivedAt),
  );
}
