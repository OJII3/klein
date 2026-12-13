import type { Logger } from "pino";

import { formatMonthlyUsageStatus } from "./format-monthly-usage-status";
import type { GetMonthlyUsageLimit } from "./get-monthly-usage-limit";

export interface DiscordActivityPort {
  setActivity(name: string): void;
}

export interface DiscordUsageStatusUpdaterDependencies {
  readonly getMonthlyUsageLimit?: GetMonthlyUsageLimit;
  readonly activity: DiscordActivityPort;
  readonly logger?: Logger;
}

export function createDiscordUsageStatusUpdater(
  dependencies: DiscordUsageStatusUpdaterDependencies,
): () => Promise<void> {
  return async () => {
    try {
      if (!dependencies.getMonthlyUsageLimit) return;
      const monthly = await dependencies.getMonthlyUsageLimit();
      dependencies.activity.setActivity(formatMonthlyUsageStatus(monthly));
    } catch (error) {
      dependencies.logger?.warn(
        { err: error, event: "discord_usage_status_update_failed" },
        "Failed to update Discord usage status",
      );
    }
  };
}
