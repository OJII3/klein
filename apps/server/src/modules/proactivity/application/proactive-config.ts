import type { ProactiveDeliveryMode } from "@shared/model/proactivity/proactive-preferences";
import type { ProactivePolicyDefaults } from "../domain/proactive-delivery-policy";
import {
  resolveCheckInConfig,
  type CheckInFeatureConfig,
  type ResolvedCheckInConfig,
} from "./proactive-check-in-config";

const DEFAULT_PROACTIVE_DELIVERY_MODE = "interrupt";
const DEFAULT_PROACTIVE_MAX_PER_DAY = 8;
const DEFAULT_PROACTIVE_PUBLIC_CHANNELS = false;
const DEFAULT_PROMISE_GUARD = "log";

export interface ProactivityFeatureConfig {
  readonly enabled: boolean;
  readonly preferencesDirectory?: string;
  readonly followUpDirectory?: string;
  readonly signalDirectory?: string;
  readonly checkIns?: CheckInFeatureConfig;
  readonly defaultMode?: ProactiveDeliveryMode;
  readonly quietHours?: { readonly start: string; readonly end: string };
  readonly digestAt?: string;
  readonly maxPerDay?: number;
  readonly publicChannels?: boolean;
  readonly promiseGuard?: "off" | "log" | "block";
}

export interface ResolvedProactivityConfig {
  readonly enabled: boolean;
  readonly preferencesDirectory: string;
  readonly followUpDirectory: string;
  readonly signalDirectory: string;
  readonly defaults: ProactivePolicyDefaults;
  readonly promiseGuard: "off" | "log" | "block";
  readonly checkIns: ResolvedCheckInConfig;
}

export interface ProactivityDirectories {
  readonly preferencesDirectory: string;
  readonly followUpDirectory: string;
  readonly signalDirectory: string;
}

export function resolveProactivityConfig(
  config: ProactivityFeatureConfig | undefined,
  directories: ProactivityDirectories,
): ResolvedProactivityConfig {
  const enabled = config?.enabled ?? false;

  return {
    enabled,
    preferencesDirectory: directories.preferencesDirectory,
    followUpDirectory: directories.followUpDirectory,
    signalDirectory: directories.signalDirectory,
    defaults: {
      defaultMode: config?.defaultMode ?? DEFAULT_PROACTIVE_DELIVERY_MODE,
      ...(config?.quietHours ? { quietHours: { ...config.quietHours } } : {}),
      ...(config?.digestAt ? { digestAt: config.digestAt } : {}),
      maxPerDay: config?.maxPerDay ?? DEFAULT_PROACTIVE_MAX_PER_DAY,
      publicChannels: config?.publicChannels ?? DEFAULT_PROACTIVE_PUBLIC_CHANNELS,
    },
    promiseGuard: config?.promiseGuard ?? DEFAULT_PROMISE_GUARD,
    checkIns: resolveCheckInConfig(config?.checkIns, enabled),
  };
}
