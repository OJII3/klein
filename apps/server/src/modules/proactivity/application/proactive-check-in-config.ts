const DEFAULT_CHECK_IN_TIMES = ["08:30", "21:30"] as const;
const DEFAULT_CHECK_IN_QUIET_HOURS = { start: "23:00", end: "07:00" } as const;
const DEFAULT_CHECK_IN_MAX_PER_DAY = 2;

export interface CheckInFeatureConfig {
  readonly enabled: boolean;
  readonly times?: readonly string[];
  readonly quietHours?: { readonly start: string; readonly end: string };
  readonly maxPerDay?: number;
}

export interface ResolvedCheckInConfig {
  readonly enabled: boolean;
  readonly times: readonly string[];
  readonly quietHours: { readonly start: string; readonly end: string };
  readonly maxPerDay: number;
}

export function resolveCheckInConfig(
  config: CheckInFeatureConfig | undefined,
  proactivityEnabled: boolean,
): ResolvedCheckInConfig {
  return {
    enabled: proactivityEnabled && (config?.enabled ?? false),
    times: [...(config?.times ?? DEFAULT_CHECK_IN_TIMES)],
    quietHours: { ...(config?.quietHours ?? DEFAULT_CHECK_IN_QUIET_HOURS) },
    maxPerDay: config?.maxPerDay ?? DEFAULT_CHECK_IN_MAX_PER_DAY,
  };
}
