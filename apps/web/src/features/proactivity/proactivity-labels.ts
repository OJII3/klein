import type {
  FollowUpStatus,
  FollowUpWatcherKind,
  InitiativeGoalDelivery,
  InitiativeGoalRisk,
  InitiativeGoalStatus,
  ProactiveDeliveryMode,
  ProactiveSignalStatus,
  ProactiveSignalView,
  ProactiveTopicMode,
  ProactiveUrgency,
} from "@klein/webui-api";

export const SIGNAL_STATUS_LABELS: Readonly<Record<ProactiveSignalStatus, string>> = {
  queued: "Queued",
  surfaced: "Surfaced",
  dismissed: "Dismissed",
  expired: "Expired",
};

export const SIGNAL_STATUS_TONES: Readonly<Record<ProactiveSignalStatus, string>> = {
  queued: "badge-success badge-soft",
  surfaced: "badge-info badge-soft",
  dismissed: "badge-ghost",
  expired: "badge-ghost",
};

export const URGENCY_LABELS: Readonly<Record<ProactiveUrgency, string>> = {
  now: "Now",
  today: "Today",
  digest: "Digest",
  silent: "Silent",
};

export const URGENCY_TONES: Readonly<Record<ProactiveUrgency, string>> = {
  now: "badge-error badge-soft",
  today: "badge-warning badge-soft",
  digest: "badge-info badge-soft",
  silent: "badge-ghost",
};

export const DELIVERY_LABELS: Readonly<Record<ProactiveDeliveryMode, string>> = {
  interrupt: "Interrupt",
  attach: "Attach",
  digest: "Digest",
  silent: "Silent",
};

export const FOLLOW_UP_STATUS_LABELS: Readonly<Record<FollowUpStatus, string>> = {
  active: "Active",
  notified: "Notified",
  done: "Done",
  orphaned: "Orphaned",
  expired: "Expired",
  dismissed: "Dismissed",
};

export const FOLLOW_UP_STATUS_TONES: Readonly<Record<FollowUpStatus, string>> = {
  active: "badge-success badge-soft",
  notified: "badge-info badge-soft",
  done: "badge-ghost",
  orphaned: "badge-warning badge-soft",
  expired: "badge-ghost",
  dismissed: "badge-ghost",
};

export const WATCHER_LABELS: Readonly<Record<FollowUpWatcherKind, string>> = {
  watch: "Watch",
  reminder: "Reminder",
  worker: "Worker",
};

export const GOAL_STATUS_LABELS: Readonly<Record<InitiativeGoalStatus, string>> = {
  scheduled: "Scheduled",
  running: "Running",
  ready: "Ready",
  delivered: "Delivered",
  dismissed: "Dismissed",
  expired: "Expired",
  failed: "Failed",
};

export const GOAL_STATUS_TONES: Readonly<Record<InitiativeGoalStatus, string>> = {
  scheduled: "badge-info badge-soft",
  running: "badge-warning badge-soft",
  ready: "badge-success badge-soft",
  delivered: "badge-ghost",
  dismissed: "badge-ghost",
  expired: "badge-ghost",
  failed: "badge-error badge-soft",
};

export const GOAL_RISK_LABELS: Readonly<Record<InitiativeGoalRisk, string>> = {
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
};

export const GOAL_DELIVERY_LABELS: Readonly<Record<InitiativeGoalDelivery, string>> = {
  interrupt: "Interrupt",
  attach: "Attach",
  digest: "Digest",
  silent: "Silent",
};

export const TOPIC_MODE_LABELS: Readonly<Record<ProactiveTopicMode, string>> = {
  allow: "Allow",
  mute: "Mute",
  "urgent-only": "Urgent only",
};

export function countSignalStatuses(
  signals: readonly ProactiveSignalView[],
): Record<ProactiveSignalStatus, number> {
  const counts: Record<ProactiveSignalStatus, number> = {
    queued: 0,
    surfaced: 0,
    dismissed: 0,
    expired: 0,
  };
  for (const signal of signals) counts[signal.status] += 1;
  return counts;
}

export function channelLabel(channelNames: ReadonlyMap<string, string>, channelId: string): string {
  const name = channelNames.get(channelId);
  return name ? `#${name}` : channelId;
}

export function toExternalUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function scopeLabel(scope: string): string {
  if (scope === "public") return "Public";
  if (scope.startsWith("owner:")) return "Owner";
  if (scope.startsWith("user:")) return `User ${scope.slice("user:".length)}`;
  return scope;
}
