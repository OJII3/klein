import {
  LOCATION_TRAIL_MAX_FIXES,
  LOCATION_TRAIL_WINDOW_MS,
  parseLocationFixInput,
  type LocationFix,
  type LocationFixInput,
} from "../domain/location-fix";
import type {
  LocationRecentOptions,
  LocationStore,
  LocationTrailRepository,
} from "../ports/location-store";

export interface LocationCoordinatorOptions {
  readonly now?: () => number;
  readonly trailWindowMs?: number;
  readonly maxTrailFixes?: number;
}

export class LocationCoordinator implements LocationStore {
  private readonly now: () => number;
  private readonly trailWindowMs: number;
  private readonly maxTrailFixes: number;
  private trail: LocationFix[] = [];
  private writeChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly repository: LocationTrailRepository,
    options: LocationCoordinatorOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.trailWindowMs = options.trailWindowMs ?? LOCATION_TRAIL_WINDOW_MS;
    this.maxTrailFixes = options.maxTrailFixes ?? LOCATION_TRAIL_MAX_FIXES;
  }

  async load(): Promise<void> {
    const loaded = await this.repository.load();
    this.trail = this.trim(loaded.toSorted(compareFixes), this.now());
  }

  record(input: LocationFixInput): Promise<LocationFix> {
    const parsed = parseLocationFixInput(input);
    const operation = async (): Promise<LocationFix> => {
      const now = this.now();
      const fix: LocationFix = { ...parsed, receivedAt: new Date(now).toISOString() };
      const next = await this.repository.update((current) => this.trim([...current, fix], now));
      this.trail = [...next];
      return fix;
    };
    const result = this.writeChain.then(operation, operation);
    this.writeChain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async latest(): Promise<LocationFix | null> {
    return this.trail.at(-1) ?? null;
  }

  async recent(options: LocationRecentOptions = {}): Promise<readonly LocationFix[]> {
    if (options.since === undefined) return [...this.trail];
    const sinceMs = Date.parse(options.since);
    if (!Number.isFinite(sinceMs)) return [];
    return this.trail.filter((fix) => Date.parse(fix.receivedAt) >= sinceMs);
  }

  private trim(fixes: readonly LocationFix[], nowMs: number): LocationFix[] {
    const cutoff = nowMs - this.trailWindowMs;
    const kept = fixes.filter((fix) => Date.parse(fix.receivedAt) >= cutoff);
    return kept.length > this.maxTrailFixes ? kept.slice(kept.length - this.maxTrailFixes) : kept;
  }
}

function compareFixes(left: LocationFix, right: LocationFix): number {
  return Date.parse(left.receivedAt) - Date.parse(right.receivedAt);
}
