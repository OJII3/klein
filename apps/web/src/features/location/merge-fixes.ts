import type { LocationFix } from "@klein/webui-api";

export function mergeFixes(
  current: readonly LocationFix[],
  incoming: readonly LocationFix[],
): LocationFix[] {
  const seen = new Set<string>();
  const merged: LocationFix[] = [];
  let currentIndex = 0;
  let incomingIndex = 0;
  while (currentIndex < current.length || incomingIndex < incoming.length) {
    const currentFix = current[currentIndex];
    const incomingFix = incoming[incomingIndex];
    let next: LocationFix;
    if (currentFix === undefined) {
      if (incomingFix === undefined) break;
      next = incomingFix;
      incomingIndex += 1;
    } else if (
      incomingFix === undefined ||
      Date.parse(currentFix.receivedAt) <= Date.parse(incomingFix.receivedAt)
    ) {
      next = currentFix;
      currentIndex += 1;
    } else {
      next = incomingFix;
      incomingIndex += 1;
    }
    const key = fixKey(next);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(next);
  }
  return merged;
}

function fixKey(fix: LocationFix): string {
  return JSON.stringify([
    fix.receivedAt,
    fix.latitude,
    fix.longitude,
    fix.accuracyMeters ?? null,
    fix.headingDegrees ?? null,
    fix.speedMetersPerSecond ?? null,
  ]);
}
