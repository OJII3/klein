import type { LocationFix, LocationFixInput } from "../domain/location-fix";

export interface LocationRecentOptions {
  readonly since?: string;
}

export interface LocationReader {
  latest(): Promise<LocationFix | null>;
  recent(options?: LocationRecentOptions): Promise<readonly LocationFix[]>;
}

export interface LocationStore extends LocationReader {
  record(input: LocationFixInput): Promise<LocationFix>;
}

export interface LocationTrailRepository {
  load(): Promise<readonly LocationFix[]>;
  update(
    mutate: (current: readonly LocationFix[]) => readonly LocationFix[],
  ): Promise<readonly LocationFix[]>;
}
