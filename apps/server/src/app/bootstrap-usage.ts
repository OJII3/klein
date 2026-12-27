import type { Logger } from "pino";

import type { AppConfig } from "./config/config-schema";
import {
  createDiscordUsageStatusUpdater,
  type DiscordActivityPort,
  createGetMonthlyUsageLimit,
} from "@modules/usage";
import { resolveUsageProvider } from "@modules/usage/composition";

export interface DiscordUsageRuntimeDependencies {
  readonly agentDirectory: string;
  readonly provider: AppConfig["llm"]["provider"];
  readonly providerApiKeys: ReadonlyMap<string, string>;
  readonly activity: DiscordActivityPort;
  readonly logger: Logger;
}

export function createDiscordUsageRuntime(dependencies: DiscordUsageRuntimeDependencies) {
  const usageProvider = resolveUsageProvider({
    agentDirectory: dependencies.agentDirectory,
    provider: dependencies.provider,
    providerApiKeys: dependencies.providerApiKeys,
  });
  const getMonthlyUsageLimit = usageProvider
    ? createGetMonthlyUsageLimit(usageProvider)
    : undefined;
  return {
    updateDiscordUsageStatus: createDiscordUsageStatusUpdater({
      ...(getMonthlyUsageLimit ? { getMonthlyUsageLimit } : {}),
      activity: dependencies.activity,
      logger: dependencies.logger,
    }),
  };
}
