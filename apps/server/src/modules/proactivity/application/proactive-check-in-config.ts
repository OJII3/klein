import type { AppConfig } from "@app/config-schema";

const DEFAULT_CHECK_IN_TIMES = ["08:30", "21:30"] as const;
const DEFAULT_CHECK_IN_QUIET_HOURS = { start: "23:00", end: "07:00" } as const;
const DEFAULT_CHECK_IN_MAX_PER_DAY = 2;

export interface ResolvedCheckInConfig {
  readonly enabled: boolean;
  readonly times: readonly string[];
  readonly quietHours: { readonly start: string; readonly end: string };
  readonly maxPerDay: number;
}

export function resolveCheckInConfig(
  config: AppConfig,
  proactivityEnabled: boolean,
): ResolvedCheckInConfig {
  const checkIns = config.features.proactivity?.checkIns;

  return {
    enabled: proactivityEnabled && (checkIns?.enabled ?? false),
    times: [...(checkIns?.times ?? DEFAULT_CHECK_IN_TIMES)],
    quietHours: { ...(checkIns?.quietHours ?? DEFAULT_CHECK_IN_QUIET_HOURS) },
    maxPerDay: checkIns?.maxPerDay ?? DEFAULT_CHECK_IN_MAX_PER_DAY,
  };
}
