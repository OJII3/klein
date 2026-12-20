import type { AccessScope } from "@shared/kernel/access";

export interface ProactiveWatcherInfo {
  readonly cadenceLabel: string;
  readonly active: boolean;
}

export interface ProactiveWatcherLookup {
  find(
    kind: "watch" | "reminder",
    id: string,
    channelId: string,
    accessScope: AccessScope,
  ): Promise<ProactiveWatcherInfo | undefined>;
}
