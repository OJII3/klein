import type { AccessScope } from "@shared/model/access";

import type { FollowUp, FollowUpWatcher } from "../domain/follow-up";
import type { DeliveryDecision } from "@shared/model/proactivity/proactive-delivery";
import type { ProactiveDeliveryMode } from "@shared/model/proactivity/proactive-preferences";
import type { ProactiveSignal } from "@shared/model/proactivity/proactive-signal";

export interface ProactiveContext {
  readonly preferences?: string;
  readonly waitingOn?: string;
  readonly pendingSignals?: string;
  /** Why: Signals included in `pendingSignals`, to mark surfaced once the turn replies. */
  readonly pendingSignalsToSurface?: readonly ProactiveSignal[];
}

export interface ProactiveWatchSubject {
  readonly id: string;
  readonly channelId: string;
  readonly accessScope: AccessScope;
  readonly ownerFeaturesAllowed?: boolean;
  readonly name: string;
  readonly message: string;
  readonly priority?: "normal" | "urgent";
}

export interface WatchSignalInput {
  readonly watch: ProactiveWatchSubject;
  readonly output: string;
  readonly now: number;
}

export interface GoalSignalInput {
  readonly goalId: string;
  readonly channelId: string;
  readonly accessScope: AccessScope;
  readonly ownerFeaturesAllowed?: boolean;
  readonly topic: string;
  readonly summary: string;
  readonly delivery?: ProactiveDeliveryMode;
  readonly expiresAt?: string;
  readonly now: number;
}

export interface WatchSignalResult {
  readonly decision: DeliveryDecision;
  readonly signal: ProactiveSignal;
}

export interface ProactiveDigestBatch {
  readonly channelId: string;
  readonly accessScope: AccessScope;
  readonly ownerFeaturesAllowed?: boolean;
  readonly signals: readonly ProactiveSignal[];
  readonly text: string;
}

export interface ProactiveToolOperations {
  createFollowUp(input: {
    readonly channelId: string;
    readonly accessScope: AccessScope;
    readonly ownerFeaturesAllowed?: boolean;
    readonly subject: string;
    readonly watcher: FollowUpWatcher;
  }): Promise<FollowUp>;
  listFollowUps(channelId: string, accessScope: AccessScope): Promise<readonly FollowUp[]>;
  closeFollowUp(
    channelId: string,
    accessScope: AccessScope,
    id: string,
    status: "done" | "dismissed",
  ): Promise<boolean>;
  listQueuedSignals(
    channelId: string,
    accessScope: AccessScope,
  ): Promise<readonly ProactiveSignal[]>;
  dismissSignal(channelId: string, accessScope: AccessScope, id: string): Promise<boolean>;
}

export interface ProactiveDeliveryOperations {
  getContext(input: {
    readonly channelId: string;
    readonly accessScope: AccessScope;
  }): Promise<ProactiveContext>;
  markPendingSignalsSurfaced(signals: readonly ProactiveSignal[]): Promise<void>;
  ingestWatchSignal(input: WatchSignalInput): Promise<WatchSignalResult>;
  markSignalsSurfaced(
    signals: readonly ProactiveSignal[],
    mode: ProactiveDeliveryMode,
    now: number,
  ): Promise<void>;
  collectDueDigests(now: number): Promise<readonly ProactiveDigestBatch[]>;
  markWatcherCompleted(kind: FollowUpWatcher["kind"], id: string): Promise<void>;
}

export interface ProactiveWatchDelivery {
  ingestWatchSignal(input: WatchSignalInput): Promise<WatchSignalResult>;
  markSignalsSurfaced(
    signals: readonly ProactiveSignal[],
    mode: ProactiveDeliveryMode,
    now: number,
  ): Promise<void>;
  markWatcherCompleted(kind: FollowUpWatcher["kind"], id: string): Promise<void>;
}

export interface ProactiveSignalIntake {
  ingestGoalResult(input: GoalSignalInput): Promise<WatchSignalResult>;
  dismissSignal(channelId: string, accessScope: AccessScope, id: string): Promise<boolean>;
}
