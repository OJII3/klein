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

export const DEFAULT_PROACTIVE_PREFERENCES: ProactivePreferences = {
  delivery: {},
  topics: [],
  notes: [],
};

export const PROACTIVE_PREFERENCES_TITLE = "# Proactive preferences";

export const PROACTIVE_PREFERENCES_SECTION_HEADINGS = {
  delivery: "Delivery",
  topics: "Topics",
  notes: "Notes",
} as const;

const TOPIC_MODE_LABELS: Readonly<Record<ProactiveTopicMode, string>> = {
  allow: "allow",
  mute: "mute",
  "urgent-only": "allow urgent",
};

export function renderProactivePreferences(preferences: ProactivePreferences): string {
  const lines = [
    PROACTIVE_PREFERENCES_TITLE,
    "",
    `## ${PROACTIVE_PREFERENCES_SECTION_HEADINGS.delivery}`,
  ];
  const { delivery } = preferences;
  if (delivery.defaultMode !== undefined) {
    lines.push(`- default: ${delivery.defaultMode}`);
  }
  if (delivery.quietHours !== undefined) {
    lines.push(`- quiet_hours: ${delivery.quietHours.start}-${delivery.quietHours.end}`);
  }
  if (delivery.digestAt !== undefined) {
    lines.push(`- digest_at: ${delivery.digestAt}`);
  }
  if (delivery.maxPerDay !== undefined) {
    lines.push(`- max_per_day: ${delivery.maxPerDay}`);
  }

  lines.push("", `## ${PROACTIVE_PREFERENCES_SECTION_HEADINGS.topics}`);
  for (const topic of preferences.topics) {
    lines.push(renderProactiveTopicLine(topic));
  }

  lines.push("", `## ${PROACTIVE_PREFERENCES_SECTION_HEADINGS.notes}`);
  for (const note of preferences.notes) {
    lines.push(`- ${note}`);
  }

  return `${lines.join("\n")}\n`;
}

export function renderProactiveTopicLine(topic: ProactiveTopicPreference): string {
  return `- ${topic.topic}: ${TOPIC_MODE_LABELS[topic.mode]}${
    topic.until !== undefined ? ` until ${topic.until}` : ""
  }`;
}
