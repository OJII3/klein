import { resolve } from "node:path";

import type { AppConfig } from "@app/config-schema";

import type { ProactivePolicyDefaults } from "../domain/proactive-delivery-policy";
import { resolveCheckInConfig, type ResolvedCheckInConfig } from "./proactive-check-in-config";

const DEFAULT_PROACTIVE_DELIVERY_MODE = "interrupt";
const DEFAULT_PROACTIVE_MAX_PER_DAY = 8;
const DEFAULT_PROACTIVE_PUBLIC_CHANNELS = false;
const DEFAULT_PROMISE_GUARD = "log";

export interface ResolvedProactivityConfig {
  readonly enabled: boolean;
  readonly preferencesDirectory: string;
  readonly followUpDirectory: string;
  readonly signalDirectory: string;
  readonly defaults: ProactivePolicyDefaults;
  readonly promiseGuard: "off" | "log" | "block";
  readonly checkIns: ResolvedCheckInConfig;
}

export function resolveProactivityConfig(
  config: AppConfig,
  stateDir: string,
): ResolvedProactivityConfig {
  const proactivity = config.features.proactivity;
  const enabled = proactivity?.enabled ?? false;

  return {
    enabled,
    preferencesDirectory: resolve(
      proactivity?.preferencesDirectory ?? resolve(stateDir, "proactive/preferences"),
    ),
    followUpDirectory: resolve(
      proactivity?.followUpDirectory ?? resolve(stateDir, "proactive/follow-ups"),
    ),
    signalDirectory: resolve(
      proactivity?.signalDirectory ?? resolve(stateDir, "proactive/signals"),
    ),
    defaults: {
      defaultMode: proactivity?.defaultMode ?? DEFAULT_PROACTIVE_DELIVERY_MODE,
      ...(proactivity?.quietHours ? { quietHours: { ...proactivity.quietHours } } : {}),
      ...(proactivity?.digestAt ? { digestAt: proactivity.digestAt } : {}),
      maxPerDay: proactivity?.maxPerDay ?? DEFAULT_PROACTIVE_MAX_PER_DAY,
      publicChannels: proactivity?.publicChannels ?? DEFAULT_PROACTIVE_PUBLIC_CHANNELS,
    },
    promiseGuard: proactivity?.promiseGuard ?? DEFAULT_PROMISE_GUARD,
    checkIns: resolveCheckInConfig(config, enabled),
  };
}
