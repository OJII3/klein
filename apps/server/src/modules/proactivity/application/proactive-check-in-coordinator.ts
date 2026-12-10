import type { Logger } from "pino";

import type { AgentEvent } from "@agents/core/agent-event";
import type { ConversationKey } from "@app/channel-session-state-store";
import type { DiscordOperatingState } from "@modules/discord/domain/discord-operating-state";
import type { DiscordChannelApi } from "@modules/discord/ports/discord-channel-api";
import { ownerAccessScope, type AccessScope } from "@shared/access";

import { japanDateKey, parseJapanTime } from "../domain/japan-time";
import { markProactiveCheckInDelivered } from "../domain/proactive-check-in-state";
import { dueCheckInSlots } from "../domain/proactive-check-in-schedule";
import type { CheckInClock } from "../ports/check-in-clock";
import type { ProactiveCheckInStateStore } from "../ports/proactive-check-in-state-store";
import type { ResolvedCheckInConfig } from "./proactive-check-in-config";

export interface ProactiveCheckInPrompt {
  readonly conversationKey: ConversationKey;
  readonly accessScope: AccessScope;
  readonly event: AgentEvent;
}

export interface ProactiveCheckInPromptTarget {
  promptEvent(input: ProactiveCheckInPrompt): Promise<unknown>;
}

export interface ProactiveCheckInCoordinatorOptions {
  readonly config: ResolvedCheckInConfig;
  readonly stateStore: ProactiveCheckInStateStore;
  readonly operatingState: Pick<DiscordOperatingState, "isActive">;
  readonly channelApi: Pick<DiscordChannelApi, "getOrCreateDirectMessageChannel">;
  readonly ownerUserId: string;
  readonly promptEvent?: (input: ProactiveCheckInPrompt) => Promise<unknown>;
  readonly agentCoordinator?: ProactiveCheckInPromptTarget;
  readonly clock?: CheckInClock;
  readonly now?: () => number;
  readonly logger?: Logger;
}

export class ProactiveCheckInCoordinator {
  private ticking = false;

  constructor(private readonly options: ProactiveCheckInCoordinatorOptions) {}

  async tick(now = this.now()): Promise<void> {
    if (!this.options.config.enabled || !this.options.operatingState.isActive()) return;
    if (this.ticking) return;
    this.ticking = true;

    try {
      const state = await this.options.stateStore.load();
      const due = dueCheckInSlots({
        times: this.options.config.times,
        quietHours: this.options.config.quietHours,
        maxPerDay: this.options.config.maxPerDay,
        state,
        now,
      });
      if (due.length === 0) return;

      let channelId: string | undefined;
      try {
        channelId = await this.options.channelApi.getOrCreateDirectMessageChannel(
          this.options.ownerUserId,
        );
      } catch (error) {
        this.options.logger?.warn(
          { err: error, event: "proactive_check_in_channel_failed" },
          "Failed to resolve the owner direct message channel",
        );
        return;
      }
      if (channelId === undefined) return;

      let current = state;
      for (const slot of due) {
        if (!this.options.operatingState.isActive()) return;

        try {
          await this.prompt({
            conversationKey: { kind: "discord", channelId },
            accessScope: ownerAccessScope(this.options.ownerUserId),
            event: createCheckInEvent(slot, now),
          });
          current = markProactiveCheckInDelivered(current, japanDateKey(now), slot);
          await this.options.stateStore.save(current);
        } catch (error) {
          this.options.logger?.warn(
            {
              err: error,
              event: "proactive_check_in_delivery_failed",
              slot,
            },
            "Failed to deliver a proactive check-in",
          );
          return;
        }
        this.options.logger?.info(
          {
            event: "proactive_check_in_delivered",
            channelId,
            date: japanDateKey(now),
            slot,
          },
          "Delivered a proactive check-in",
        );
      }
    } finally {
      this.ticking = false;
    }
  }

  private prompt(input: ProactiveCheckInPrompt): Promise<unknown> {
    if (this.options.promptEvent) return this.options.promptEvent(input);
    if (this.options.agentCoordinator) {
      return this.options.agentCoordinator.promptEvent(input);
    }
    throw new Error("A check-in prompt target is not configured.");
  }

  private now(): number {
    return this.options.now?.() ?? this.options.clock?.now() ?? Date.now();
  }
}

function createCheckInEvent(slot: string, now: number): AgentEvent {
  const hour = parseJapanTime(slot).hour;
  const period = hour < 12 ? "morning" : "evening";
  return {
    id: `proactive:checkin:${japanDateKey(now)}:${slot}`,
    occurredAt: new Date(now).toISOString(),
    type: "proactive.checkin",
    source: "proactivity",
    content: [
      {
        type: "text",
        text:
          `This is the ${period} check-in (${slot} JST). ` +
          "If there is something worth saying, say it briefly. " +
          "If there is nothing to report, you may spend this slot on one small self-directed probe (load the `curiosity` skill); otherwise stay silent.",
      },
    ],
  };
}
