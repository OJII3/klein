import { randomUUID } from "node:crypto";

import type { Logger } from "pino";

import type { WorkerControl } from "@shared/model/worker/worker-control";
import type { AccessScope } from "@shared/model/access";

import {
  formatFollowUp,
  isFollowUpExpired,
  markFollowUpDone,
  markFollowUpExpired,
  markFollowUpNotified,
  markFollowUpOrphaned,
  type FollowUp,
  type FollowUpWatcher,
} from "../domain/follow-up";
import {
  japanDateKey,
  japanTimestampForDateTime,
  japanTimestampForToday,
} from "@shared/kernel/japan-time";
import { describeDeliveryMode } from "../domain/proactive-delivery-mode";
import { decideDelivery, type ProactivePolicyDefaults } from "../domain/proactive-delivery-policy";
import type { DeliveryDecision } from "@shared/model/proactivity/proactive-delivery";
import type {
  ProactiveDeliveryMode,
  ProactivePreferences,
} from "@shared/model/proactivity/proactive-preferences";
import { renderProactivePreferences } from "./proactive-preference-renderer";
import type { ProactivePreferenceTarget } from "../domain/proactive-preference-scope";
import {
  createSignalDedupeKey,
  formatSignal,
  isSignalExpired,
  markSignalDismissed,
  markSignalExpired,
  markSignalSurfaced,
} from "../domain/proactive-signal";
import type { ProactiveSignal, ProactiveUrgency } from "@shared/model/proactivity/proactive-signal";
import type { FollowUpStore } from "../ports/follow-up-store";
import type { ProactivePreferenceStore } from "../ports/proactive-preference-store";
import type { ProactiveSignalStore } from "../ports/proactive-signal-store";
import type { SignalTitleGenerator } from "../ports/signal-title-generator";
import type { ProactiveWatcherLookup } from "../ports/proactive-watcher-lookup";

const MAX_WAITING_ON_LINES = 8;
const MAX_PENDING_SIGNALS = 5;
const SIGNAL_EVIDENCE_LIMIT = 2_000;
const SIGNAL_LIFETIME_MS = 7 * 24 * 60 * 60 * 1_000;
const DIGEST_INSTRUCTION =
  "There are collected signals you may report together. Share the 1 or 2 most relevant items briefly in your own character's voice rather than listing them all. Call `discord_silent` only if none is worth mentioning.";
const PENDING_SIGNALS_INSTRUCTION =
  "These topics were collected for you in earlier work. When replying, weave in a relevant item naturally—or add one brief follow-up note if helpful—without dumping them all at once.";

export interface ProactiveCoordinatorOptions {
  readonly preferenceStore: ProactivePreferenceStore;
  readonly followUpStore: FollowUpStore;
  readonly signalStore: ProactiveSignalStore;
  readonly watcherLookup: ProactiveWatcherLookup;
  readonly workers: Pick<WorkerControl, "list">;
  readonly defaults: ProactivePolicyDefaults;
  readonly titleGenerator?: SignalTitleGenerator;
  readonly onSignalSurfaced?: (
    signal: ProactiveSignal,
    mode: ProactiveDeliveryMode,
    now: number,
  ) => Promise<void>;
  readonly logger?: Logger;
  readonly now?: () => number;
}

import type {
  GoalSignalInput,
  ProactiveContext,
  ProactiveDeliveryOperations,
  ProactiveDigestBatch,
  ProactiveSignalIntake,
  ProactiveToolOperations,
  WatchSignalInput,
  WatchSignalResult,
} from "../ports/proactive-operations";

export type {
  GoalSignalInput,
  ProactiveContext,
  ProactiveDigestBatch,
  WatchSignalInput,
  WatchSignalResult,
};

interface ResolvedWatcher {
  readonly cadenceLabel: string;
  readonly active: boolean;
}

export class ProactiveCoordinator
  implements ProactiveToolOperations, ProactiveDeliveryOperations, ProactiveSignalIntake
{
  constructor(private readonly options: ProactiveCoordinatorOptions) {}

  async getContext(input: {
    readonly channelId: string;
    readonly accessScope: AccessScope;
  }): Promise<ProactiveContext> {
    const preferences = await this.readPreferencesContext(input);
    const [followUps, pending] = await Promise.all([
      this.synchronizeFollowUps(input.channelId, input.accessScope),
      this.collectPendingSignals(input.channelId, input.accessScope),
    ]);
    const waitingOn = formatWaitingOn(followUps);

    return {
      ...(preferences !== undefined ? { preferences } : {}),
      ...(waitingOn !== undefined ? { waitingOn } : {}),
      ...(pending.text !== undefined ? { pendingSignals: pending.text } : {}),
      ...(pending.signals.length > 0 ? { pendingSignalsToSurface: pending.signals } : {}),
    };
  }

  async markPendingSignalsSurfaced(signals: readonly ProactiveSignal[]): Promise<void> {
    if (signals.length === 0) return;
    const now = this.now();
    const queued: ProactiveSignal[] = [];
    for (const signal of signals) {
      const current = await this.options.signalStore.get(signal.id);
      if (
        !current ||
        current.status !== "queued" ||
        current.delivery === undefined ||
        !describeDeliveryMode(current.delivery.mode).attaches
      ) {
        continue;
      }
      if (isSignalExpired(current, now)) {
        await this.options.signalStore.mutate(signal.id, (stored) =>
          stored.status === "queued" && isSignalExpired(stored, now)
            ? markSignalExpired(stored, now)
            : undefined,
        );
        continue;
      }
      queued.push(current);
    }
    if (queued.length > 0) await this.markSignalsSurfaced(queued, "attach", now);
  }

  async ingestWatchSignal(input: WatchSignalInput): Promise<WatchSignalResult> {
    const { watch, now } = input;
    const evidenceText = input.output.slice(0, SIGNAL_EVIDENCE_LIMIT);
    const ownerFeaturesAllowed = watch.ownerFeaturesAllowed === true;
    const signal: ProactiveSignal = {
      version: 1,
      id: randomUUID(),
      channelId: watch.channelId,
      accessScope: watch.accessScope,
      ...(ownerFeaturesAllowed ? { ownerFeaturesAllowed: true } : {}),
      audience: watch.accessScope === "public" ? "public" : "owner",
      source: { kind: "watch", ref: watch.id },
      topic: watch.name,
      title: normalizeInlineText(watch.name),
      summary: watch.message,
      ...(evidenceText.length > 0 ? { evidence: { text: evidenceText } } : {}),
      urgency: watch.priority === "urgent" ? "now" : "today",
      dedupeKey: createSignalDedupeKey({
        sourceKind: "watch",
        sourceRef: watch.id,
        topic: watch.name,
        evidence: { text: evidenceText },
      }),
      observedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + SIGNAL_LIFETIME_MS).toISOString(),
      status: "queued",
    };

    return this.ingestSignal(signal, now);
  }

  async ingestGoalResult(
    input: GoalSignalInput,
  ): Promise<{ readonly decision: DeliveryDecision; readonly signal: ProactiveSignal }> {
    const urgency: ProactiveUrgency =
      input.delivery === undefined ? "today" : describeDeliveryMode(input.delivery).urgency;
    const summary = input.summary.slice(0, SIGNAL_EVIDENCE_LIMIT);
    const ownerFeaturesAllowed = input.ownerFeaturesAllowed === true;
    const signal: ProactiveSignal = {
      version: 1,
      id: randomUUID(),
      channelId: input.channelId,
      accessScope: input.accessScope,
      ...(ownerFeaturesAllowed ? { ownerFeaturesAllowed: true } : {}),
      audience: input.accessScope === "public" ? "public" : "owner",
      source: { kind: "goal", ref: input.goalId },
      topic: input.topic,
      title: normalizeInlineText(input.topic),
      summary,
      urgency,
      ...(input.delivery !== undefined ? { requestedMode: input.delivery } : {}),
      dedupeKey: createSignalDedupeKey({
        sourceKind: "goal",
        sourceRef: input.goalId,
        topic: input.topic,
        evidence: { text: summary },
      }),
      observedAt: new Date(input.now).toISOString(),
      expiresAt: input.expiresAt ?? new Date(input.now + SIGNAL_LIFETIME_MS).toISOString(),
      status: "queued",
    };

    return this.ingestSignal(signal, input.now);
  }

  private async ingestSignal(
    signal: ProactiveSignal,
    now: number,
  ): Promise<{ readonly decision: DeliveryDecision; readonly signal: ProactiveSignal }> {
    const duplicate = await this.options.signalStore.findActiveByDedupeKey(signal.dedupeKey);
    if (duplicate) {
      return { decision: { mode: "silent", reason: "duplicate" }, signal: duplicate };
    }

    const preferences = await this.options.preferenceStore.read({
      channelId: signal.channelId,
      accessScope: signal.accessScope,
    });
    const deliveredToday = await this.options.signalStore.countSurfacedSince(
      signal.channelId,
      signal.accessScope,
      japanDayStartIso(now),
    );
    const decision = decideDelivery({
      signal,
      preferences,
      defaults: this.options.defaults,
      now,
      publicChannel: signal.accessScope === "public",
      deliveredToday,
    });

    if (describeDeliveryMode(decision.mode).silent) {
      const surfaced = markSignalSurfaced(signal, "silent", now);
      await this.options.signalStore.create(surfaced);
      return { decision, signal: surfaced };
    }

    const queued: ProactiveSignal = {
      ...signal,
      title: await this.resolveSignalTitle(signal),
      delivery: { mode: decision.mode },
    };
    await this.options.signalStore.create(queued);
    return { decision, signal: queued };
  }

  private async resolveSignalTitle(signal: ProactiveSignal): Promise<string> {
    const generator = this.options.titleGenerator;
    if (!generator) return normalizeInlineText(signal.topic);

    try {
      const title = normalizeInlineText(
        await generator.generateTitle({
          source: signal.source,
          topic: signal.topic,
          summary: signal.summary,
          ...(signal.evidence !== undefined ? { evidence: signal.evidence } : {}),
        }),
      );
      if (title.length > 0) return title;
      throw new Error("The signal title generator returned an empty title.");
    } catch (error) {
      this.options.logger?.warn(
        { err: error, event: "proactive_signal_title_failed", signalId: signal.id },
        "Failed to generate a signal title",
      );
      return normalizeInlineText(signal.topic);
    }
  }

  async collectDueDigests(now: number): Promise<readonly ProactiveDigestBatch[]> {
    const queued = (await this.options.signalStore.listAllQueued()).filter(
      (signal) =>
        signal.delivery !== undefined && describeDeliveryMode(signal.delivery.mode).digests,
    );
    const groups = new Map<
      string,
      {
        readonly channelId: string;
        readonly accessScope: AccessScope;
        readonly ownerFeaturesAllowed: boolean;
        readonly signals: ProactiveSignal[];
      }
    >();
    for (const signal of queued) {
      const ownerFeaturesAllowed = signal.ownerFeaturesAllowed === true;
      const key = `${signal.channelId}\u0000${signal.accessScope}\u0000${ownerFeaturesAllowed}`;
      const group = groups.get(key);
      if (group) {
        group.signals.push(signal);
      } else {
        groups.set(key, {
          channelId: signal.channelId,
          accessScope: signal.accessScope,
          ownerFeaturesAllowed,
          signals: [signal],
        });
      }
    }

    const batches: ProactiveDigestBatch[] = [];
    for (const group of groups.values()) {
      const preferences = await this.options.preferenceStore.read({
        channelId: group.channelId,
        accessScope: group.accessScope,
      });
      const digestAt = preferences.delivery.digestAt ?? this.options.defaults.digestAt;
      if (digestAt === undefined) continue;

      const digestTime = japanTimestampForToday(digestAt, now);
      if (now < digestTime) continue;

      const selected: ProactiveSignal[] = [];
      for (const signal of group.signals) {
        if (isSignalExpired(signal, now)) {
          await this.options.signalStore.mutate(signal.id, (stored) =>
            stored.status === "queued" && isSignalExpired(stored, now)
              ? markSignalExpired(stored, now)
              : undefined,
          );
          continue;
        }
        if (Date.parse(signal.observedAt) >= digestTime) continue;
        selected.push(signal);
      }
      if (selected.length === 0) continue;

      await this.markSignalsSurfaced(selected, "digest", now);
      batches.push({
        channelId: group.channelId,
        accessScope: group.accessScope,
        ...(group.ownerFeaturesAllowed ? { ownerFeaturesAllowed: true } : {}),
        signals: selected,
        text: [DIGEST_INSTRUCTION, ...selected.map((signal) => formatSignal(signal))].join("\n"),
      });
    }

    return batches;
  }

  async markSignalsSurfaced(
    signals: readonly ProactiveSignal[],
    mode: ProactiveDeliveryMode,
    now: number,
  ): Promise<void> {
    for (const signal of signals) {
      const surfaced = await this.options.signalStore.mutate(signal.id, (current) =>
        current.status === "queued" ? markSignalSurfaced(current, mode, now) : undefined,
      );
      if (surfaced === undefined || describeDeliveryMode(mode).silent) continue;

      try {
        await this.options.onSignalSurfaced?.(surfaced, mode, now);
      } catch (error) {
        this.options.logger?.warn(
          { err: error, event: "proactive_signal_surfaced_hook_failed", signalId: surfaced.id },
          "Failed to run the signal surfaced hook",
        );
      }

      if (surfaced.source.kind !== "watch" || surfaced.source.ref === undefined) continue;

      const followUps = await this.options.followUpStore.listByWatcher(
        "watch",
        surfaced.source.ref,
      );
      for (const followUp of followUps) {
        if (followUp.status !== "active" && followUp.status !== "notified") continue;
        await this.options.followUpStore.mutate(followUp.id, (current) =>
          current.status === "active" || current.status === "notified"
            ? markFollowUpNotified(current, now)
            : undefined,
        );
      }
    }
  }

  async markWatcherCompleted(kind: FollowUpWatcher["kind"], id: string): Promise<void> {
    const now = this.now();
    const followUps = await this.options.followUpStore.listByWatcher(kind, id);
    for (const followUp of followUps) {
      if (followUp.status !== "active" && followUp.status !== "notified") continue;
      await this.options.followUpStore.mutate(followUp.id, (current) =>
        current.status === "active" || current.status === "notified"
          ? markFollowUpDone(current, now)
          : undefined,
      );
    }
  }

  async createFollowUp(input: {
    readonly channelId: string;
    readonly accessScope: AccessScope;
    readonly ownerFeaturesAllowed?: boolean;
    readonly subject: string;
    readonly watcher: FollowUpWatcher;
  }): Promise<FollowUp> {
    const subject = input.subject.trim();
    if (subject.length === 0) {
      throw new Error("A subject to follow up on is required.");
    }

    const resolvedWatcher = await this.resolveWatcher(
      input.watcher,
      input.channelId,
      input.accessScope,
      input.ownerFeaturesAllowed,
    );
    if (!resolvedWatcher) {
      throw new Error("The requested watch target was not found in this conversation.");
    }
    if (!resolvedWatcher.active) {
      throw new Error("The requested watch is stopped.");
    }

    const existing = (
      await this.options.followUpStore.listForScope(input.channelId, input.accessScope)
    ).find(
      (followUp) =>
        followUp.status === "active" &&
        followUp.watcher.kind === input.watcher.kind &&
        followUp.watcher.id === input.watcher.id &&
        followUp.subject === subject,
    );
    if (existing) return existing;

    const timestamp = new Date(this.now()).toISOString();
    const followUp: FollowUp = {
      version: 1,
      id: randomUUID(),
      channelId: input.channelId,
      accessScope: input.accessScope,
      subject,
      watcher: { kind: input.watcher.kind, id: input.watcher.id },
      cadenceLabel: resolvedWatcher.cadenceLabel,
      status: "active",
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await this.options.followUpStore.create(followUp);
    return followUp;
  }

  async listFollowUps(channelId: string, accessScope: AccessScope): Promise<readonly FollowUp[]> {
    return this.synchronizeFollowUps(channelId, accessScope);
  }

  async closeFollowUp(
    channelId: string,
    accessScope: AccessScope,
    id: string,
    status: "done" | "dismissed",
  ): Promise<boolean> {
    const now = this.now();
    const updated = await this.options.followUpStore.mutate(id, (current) => {
      if (current.channelId !== channelId || current.accessScope !== accessScope) return undefined;
      return status === "done"
        ? markFollowUpDone(current, now)
        : { ...current, status: "dismissed", updatedAt: new Date(now).toISOString() };
    });
    return updated !== undefined;
  }

  async listQueuedSignals(
    channelId: string,
    accessScope: AccessScope,
  ): Promise<readonly ProactiveSignal[]> {
    const now = this.now();
    const queued = await this.options.signalStore.listQueued(channelId, accessScope);
    const visible: ProactiveSignal[] = [];

    for (const signal of queued) {
      if (isSignalExpired(signal, now)) {
        await this.options.signalStore.mutate(signal.id, (stored) =>
          stored.status === "queued" && isSignalExpired(stored, now)
            ? markSignalExpired(stored, now)
            : undefined,
        );
        continue;
      }
      visible.push(signal);
    }

    return visible;
  }

  async dismissSignal(channelId: string, accessScope: AccessScope, id: string): Promise<boolean> {
    const now = this.now();
    const dismissed = await this.options.signalStore.mutate(id, (current) =>
      current.channelId === channelId && current.accessScope === accessScope
        ? markSignalDismissed(current, now)
        : undefined,
    );
    return dismissed !== undefined;
  }

  private async collectPendingSignals(
    channelId: string,
    accessScope: AccessScope,
  ): Promise<{ readonly text?: string; readonly signals: readonly ProactiveSignal[] }> {
    const now = this.now();
    const queued = await this.options.signalStore.listQueued(channelId, accessScope, "attach");
    const selected: ProactiveSignal[] = [];

    for (const signal of queued) {
      if (isSignalExpired(signal, now)) {
        await this.options.signalStore.mutate(signal.id, (stored) =>
          stored.status === "queued" && isSignalExpired(stored, now)
            ? markSignalExpired(stored, now)
            : undefined,
        );
        continue;
      }
      if (selected.length < MAX_PENDING_SIGNALS) selected.push(signal);
    }

    if (selected.length === 0) return { signals: [] };
    return {
      signals: selected,
      text: [PENDING_SIGNALS_INSTRUCTION, ...selected.map((signal) => formatSignal(signal))].join(
        "\n",
      ),
    };
  }

  private async readPreferencesContext(
    target: ProactivePreferenceTarget,
  ): Promise<string | undefined> {
    const preferences = await this.options.preferenceStore.read(target);
    return isEmptyPreferences(preferences) ? undefined : renderProactivePreferences(preferences);
  }

  private async synchronizeFollowUps(
    channelId: string,
    accessScope: AccessScope,
  ): Promise<FollowUp[]> {
    const now = this.now();
    const followUps = await this.options.followUpStore.listForScope(channelId, accessScope);
    const visible: FollowUp[] = [];

    for (const followUp of followUps) {
      if (
        followUp.status === "done" ||
        followUp.status === "dismissed" ||
        followUp.status === "expired"
      ) {
        continue;
      }

      let current = followUp;
      if (
        (current.status === "active" || current.status === "notified") &&
        isFollowUpExpired(current, now)
      ) {
        const expired = await this.options.followUpStore.mutate(current.id, (stored) =>
          (stored.status === "active" || stored.status === "notified") &&
          isFollowUpExpired(stored, now)
            ? markFollowUpExpired(stored, now)
            : undefined,
        );
        if (expired !== undefined) {
          this.options.logger?.debug(
            { event: "proactive_follow_up_expired", followUpId: expired.id },
            "Marked a follow-up as expired",
          );
        }
        continue;
      }

      if (current.status === "active" || current.status === "notified") {
        const watcher = await this.resolveWatcher(current.watcher, channelId, accessScope);
        if (!watcher) {
          const orphaned = await this.options.followUpStore.mutate(current.id, (stored) =>
            stored.status === "active" || stored.status === "notified"
              ? markFollowUpOrphaned(stored, now)
              : undefined,
          );
          if (orphaned === undefined) continue;
          current = orphaned;
          this.options.logger?.debug(
            { event: "proactive_follow_up_orphaned", followUpId: orphaned.id },
            "Marked a follow-up as orphaned",
          );
        }
      }

      visible.push(current);
    }

    return visible;
  }

  private async resolveWatcher(
    watcher: FollowUpWatcher,
    channelId: string,
    accessScope: AccessScope,
    ownerFeaturesAllowed?: boolean,
  ): Promise<ResolvedWatcher | undefined> {
    switch (watcher.kind) {
      case "watch":
      case "reminder":
        return this.options.watcherLookup.find(watcher.kind, watcher.id, channelId, accessScope);
      case "worker": {
        const ownerFeatureScopes =
          ownerFeaturesAllowed === undefined ? [true, false] : [ownerFeaturesAllowed];
        const worker = ownerFeatureScopes
          .flatMap((flag) =>
            this.options.workers.list({
              conversationKey: { kind: "discord", channelId },
              accessScope,
              ownerFeaturesAllowed: flag,
            }),
          )
          .find(
            (candidate) =>
              candidate.id === watcher.id &&
              (candidate.status === "running" || candidate.status === "idle"),
          );
        return worker ? { cadenceLabel: "when the worker finishes", active: true } : undefined;
      }
      default: {
        const exhaustive: never = watcher.kind;
        throw new Error(`Invalid watcher kind: ${String(exhaustive)}`);
      }
    }
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }
}

function formatWaitingOn(followUps: readonly FollowUp[]): string | undefined {
  const active = followUps.filter(
    (followUp) => followUp.status === "active" || followUp.status === "notified",
  );
  if (active.length === 0) return undefined;
  return active
    .slice(0, MAX_WAITING_ON_LINES)
    .map((followUp) => formatFollowUp(followUp))
    .join("\n");
}

function isEmptyPreferences(preferences: ProactivePreferences): boolean {
  const { delivery } = preferences;
  return (
    delivery.defaultMode === undefined &&
    delivery.quietHours === undefined &&
    delivery.digestAt === undefined &&
    delivery.maxPerDay === undefined &&
    preferences.topics.length === 0 &&
    preferences.notes.length === 0
  );
}

function japanDayStartIso(now: number): string {
  return new Date(japanTimestampForDateTime(japanDateKey(now), "00:00")).toISOString();
}

function normalizeInlineText(value: string): string {
  return value.replaceAll(/\s+/gu, " ").trim();
}
