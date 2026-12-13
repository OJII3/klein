import { resolve } from "node:path";

import {
  resolveProactivityConfig as resolveApplicationProactivityConfig,
  type ProactivityFeatureConfig,
  type ResolvedProactivityConfig,
} from "../application/proactive-config";

export function resolveProactivityConfig(
  config: ProactivityFeatureConfig | undefined,
  stateDir: string,
): ResolvedProactivityConfig {
  return resolveApplicationProactivityConfig(config, {
    preferencesDirectory: resolve(
      config?.preferencesDirectory ?? resolve(stateDir, "proactive/preferences"),
    ),
    followUpDirectory: resolve(
      config?.followUpDirectory ?? resolve(stateDir, "proactive/follow-ups"),
    ),
    signalDirectory: resolve(config?.signalDirectory ?? resolve(stateDir, "proactive/signals")),
  });
}
