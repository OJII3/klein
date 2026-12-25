import type { AccessScope } from "@shared/kernel/access";

import type { ProactiveDeliveryMode } from "./proactive-preferences";

export type ProactiveUrgency = "now" | "today" | "digest" | "silent";

export type ProactiveSignalStatus = "queued" | "surfaced" | "dismissed" | "expired";

export interface ProactiveSignal {
  readonly version: 1;
  readonly id: string;
  readonly channelId: string;
  readonly accessScope: AccessScope;
  /** Security: Persisted creator owner capability; older signals without it are treated as false. */
  readonly ownerFeaturesAllowed?: boolean;
  readonly audience: "owner" | "public";
  readonly source: { kind: "watch" | "worker" | "memory" | "connector" | "goal"; ref?: string };
  readonly topic: string;
  readonly title: string;
  readonly summary: string;
  readonly evidence?: { url?: string; text?: string };
  readonly urgency: ProactiveUrgency;
  readonly requestedMode?: ProactiveDeliveryMode;
  readonly dedupeKey: string;
  readonly observedAt: string;
  readonly expiresAt?: string;
  readonly status: ProactiveSignalStatus;
  readonly delivery?: {
    readonly mode: ProactiveDeliveryMode;
    readonly surfacedAt?: string;
    readonly messageIds?: readonly string[];
  };
}
