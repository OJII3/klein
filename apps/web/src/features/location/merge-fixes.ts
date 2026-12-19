import type { LocationFix } from "../../api";

export function mergeFixes(
  current: readonly LocationFix[],
  incoming: readonly LocationFix[],
): LocationFix[] {
  const byKey = new Map<string, LocationFix>();
  for (const fix of [...current, ...incoming]) {
    byKey.set(fixKey(fix), fix);
  }
  // oxlint-disable-next-line unicorn/no-array-sort
  return [...byKey.values()].sort(
    (left, right) => Date.parse(left.receivedAt) - Date.parse(right.receivedAt),
  );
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
