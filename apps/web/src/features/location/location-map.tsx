import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "preact/hooks";

import type { LocationFix } from "@klein/webui-api";

const TRAIL_COLOR = "#6aa9e9";
const LATEST_COLOR = "#3ecf8e";
const SINGLE_FIX_ZOOM = 16;

interface LocationMapProps {
  readonly fixes: readonly LocationFix[];
}

export function LocationMap({ fixes }: LocationMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersRef = useRef<L.LayerGroup | null>(null);
  const fittedRef = useRef(false);
  const tileAddedRef = useRef(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return () => undefined;
    const map = new L.Map(container, { maxZoom: 19 });
    const layers = L.layerGroup();
    mapRef.current = map;
    layersRef.current = layers;
    fittedRef.current = false;
    tileAddedRef.current = false;

    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            map.invalidateSize();
          });
    observer?.observe(container);

    return () => {
      observer?.disconnect();
      map.remove();
      mapRef.current = null;
      layersRef.current = null;
      fittedRef.current = false;
      tileAddedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layers = layersRef.current;
    if (!map || !layers) return;
    layers.clearLayers();
    if (fixes.length === 0) {
      fittedRef.current = false;
      return;
    }

    const points: L.LatLngTuple[] = fixes.map((fix) => [fix.latitude, fix.longitude]);
    const latestFix = fixes[fixes.length - 1];
    if (!latestFix) return;
    const latestPoint: L.LatLngTuple = [latestFix.latitude, latestFix.longitude];

    if (!fittedRef.current) {
      if (points.length === 1) {
        map.setView(latestPoint, SINGLE_FIX_ZOOM);
      } else {
        map.fitBounds(L.latLngBounds(points), { padding: [24, 24], maxZoom: 17 });
      }
      fittedRef.current = true;
    }

    if (!tileAddedRef.current) {
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19,
      }).addTo(map);
      tileAddedRef.current = true;
    }

    layers.addTo(map);
    if (points.length >= 2) {
      L.polyline(points, { color: TRAIL_COLOR, opacity: 0.85, weight: 4 }).addTo(layers);
    }
    L.circleMarker(latestPoint, {
      color: "#ffffff",
      fillColor: LATEST_COLOR,
      fillOpacity: 1,
      radius: 8,
      weight: 2,
    }).addTo(layers);
  }, [fixes]);

  return (
    <div className="card overflow-hidden border border-base-300 bg-base-100">
      <section
        aria-label="Shared location map"
        className="h-72 w-full sm:h-96"
        ref={containerRef}
      />
    </div>
  );
}
