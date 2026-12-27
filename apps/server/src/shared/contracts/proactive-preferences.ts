import type { AccessScope } from "@shared/kernel/access";

export type ProactiveDeliveryMode = "interrupt" | "attach" | "digest" | "silent";

export type ProactiveTopicMode = "allow" | "mute" | "urgent-only";

export interface ProactiveDeliveryPreferences {
  readonly defaultMode?: ProactiveDeliveryMode;
  readonly quietHours?: { readonly start: string; readonly end: string };
  readonly digestAt?: string;
  readonly maxPerDay?: number;
}

export interface ProactiveTopicPreference {
  readonly topic: string;
  readonly mode: ProactiveTopicMode;
  readonly until?: string;
}

export interface ProactivePreferences {
  readonly delivery: ProactiveDeliveryPreferences;
  readonly topics: readonly ProactiveTopicPreference[];
  readonly notes: readonly string[];
}

export interface ProactivePreferenceTarget {
  readonly channelId: string;
  readonly accessScope: AccessScope;
}
