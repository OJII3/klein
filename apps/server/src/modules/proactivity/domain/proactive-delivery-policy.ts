import type { DeliveryDecision } from "@shared/model/proactivity/proactive-delivery";
import type {
  ProactiveDeliveryMode,
  ProactivePreferences,
  ProactiveTopicPreference,
} from "@shared/model/proactivity/proactive-preferences";
import type { ProactiveSignal, ProactiveUrgency } from "@shared/model/proactivity/proactive-signal";
import { japanDateKey } from "@shared/kernel/japan-time";

import { describeDeliveryMode } from "./proactive-delivery-mode";
import { isWithinQuietHours } from "./quiet-hours";

export interface ProactivePolicyDefaults {
  readonly defaultMode: ProactiveDeliveryMode;
  readonly quietHours?: { readonly start: string; readonly end: string };
  readonly digestAt?: string;
  readonly maxPerDay: number;
  readonly publicChannels: boolean;
}

export const MODE_BY_URGENCY: Readonly<
  Record<Exclude<ProactiveUrgency, "today">, ProactiveDeliveryMode>
> = {
  now: "interrupt",
  digest: "digest",
  silent: "silent",
};

export function decideDelivery(input: {
  signal: ProactiveSignal;
  preferences: ProactivePreferences;
  defaults: ProactivePolicyDefaults;
  now: number;
  publicChannel: boolean;
  deliveredToday: number;
}): DeliveryDecision {
  const { signal, preferences, defaults, now, publicChannel, deliveredToday } = input;

  if (publicChannel && !defaults.publicChannels && signal.source.kind !== "watch") {
    return { mode: "silent", reason: "public-channel-disabled" };
  }

  const topicPreference = findTopicPreference(preferences.topics, signal.topic, now);
  if (topicPreference?.mode === "mute") {
    return { mode: "silent", reason: "topic-muted" };
  }
  if (topicPreference?.mode === "urgent-only" && signal.urgency !== "now") {
    return { mode: "silent", reason: "urgent-only" };
  }

  const requestedMode = signal.requestedMode;
  const baseMode =
    requestedMode ??
    (signal.urgency === "today"
      ? (preferences.delivery.defaultMode ?? defaults.defaultMode)
      : MODE_BY_URGENCY[signal.urgency]);
  const baseReason =
    requestedMode !== undefined
      ? `requested-${requestedMode}`
      : signal.urgency === "today"
        ? "default-mode"
        : `urgency-${signal.urgency}`;

  if (describeDeliveryMode(baseMode).silent) {
    return { mode: "silent", reason: baseReason };
  }

  const quietHours = preferences.delivery.quietHours ?? defaults.quietHours;
  if (quietHours && isWithinQuietHours(quietHours, now)) {
    return {
      mode: "attach",
      reason:
        requestedMode !== undefined && describeDeliveryMode(requestedMode).attaches
          ? "requested-attach"
          : "quiet-hours",
    };
  }

  const maxPerDay = preferences.delivery.maxPerDay ?? defaults.maxPerDay;
  if (signal.urgency !== "now" && deliveredToday >= maxPerDay) {
    return {
      mode: "attach",
      reason:
        requestedMode !== undefined && describeDeliveryMode(requestedMode).attaches
          ? "requested-attach"
          : "daily-limit",
    };
  }

  const digestAt = preferences.delivery.digestAt ?? defaults.digestAt;
  const withDigestAvailability = (mode: ProactiveDeliveryMode, reason: string): DeliveryDecision =>
    describeDeliveryMode(mode).requiresDigestAt && digestAt === undefined
      ? { mode: "attach", reason: "digest-unconfigured" }
      : { mode, reason };

  return withDigestAvailability(baseMode, baseReason);
}

function findTopicPreference(
  topics: readonly ProactiveTopicPreference[],
  topic: string,
  now: number,
): ProactiveTopicPreference | undefined {
  const key = normalizeTopic(topic);
  return topics.find(
    (preference) => normalizeTopic(preference.topic) === key && isPreferenceActive(preference, now),
  );
}

function isPreferenceActive(preference: ProactiveTopicPreference, now: number): boolean {
  if (preference.until === undefined) return true;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(preference.until)) {
    return japanDateKey(now) <= preference.until;
  }
  return now < Date.parse(preference.until);
}

function normalizeTopic(value: string): string {
  return value.trim().toLowerCase();
}
