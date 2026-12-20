import type { ProactiveTopicMode } from "@shared/contracts/proactive-preferences";

export type {
  ProactiveDeliveryMode,
  ProactiveDeliveryPreferences,
  ProactivePreferences,
  ProactivePreferenceTarget,
  ProactiveTopicMode,
  ProactiveTopicPreference,
} from "@shared/contracts/proactive-preferences";
export { DEFAULT_PROACTIVE_PREFERENCES } from "@shared/contracts/proactive-preferences";

export type ProactivePreferenceErrorCode =
  | "topic_required"
  | "note_required"
  | "invalid_change_kind"
  | "invalid_delivery_key"
  | "invalid_delivery_mode"
  | "invalid_quiet_hours"
  | "invalid_digest_at"
  | "invalid_max_per_day"
  | "invalid_until"
  | "invalid_preference_target";

// Format: domain errors carry only a machine-readable code; callers render English messages.
export class ProactivePreferenceError extends Error {
  constructor(
    readonly code: ProactivePreferenceErrorCode,
    readonly detail?: string,
  ) {
    super(code);
    this.name = "ProactivePreferenceError";
  }
}

export type ProactivePreferenceChange =
  | {
      readonly kind: "set_delivery";
      readonly key: "default" | "quiet_hours" | "digest_at" | "max_per_day";
      readonly value: string;
    }
  | {
      readonly kind: "set_topic";
      readonly topic: string;
      readonly mode: ProactiveTopicMode;
      readonly until?: string;
    }
  | { readonly kind: "remove_topic"; readonly topic: string }
  | { readonly kind: "add_note"; readonly text: string }
  | { readonly kind: "remove_note"; readonly text: string };
