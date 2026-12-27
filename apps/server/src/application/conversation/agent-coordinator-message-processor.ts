import type { Logger } from "pino";

import type { AgentTurnProgress } from "@agents/core/agent-runtime";
import type { DiscordConversationAgent } from "@agents/discord/discord-agent";
import { formatDiscordLocationContext } from "@agents/discord/discord-message-agent-turn";
import type {
  DiscordAccessPolicy,
  DiscordDmAccess,
} from "@modules/channel-access/domain/discord-access-policy";
import type { DiscordDmAccessRequest } from "@modules/channel-access/domain/discord-dm-access-request";
import {
  isDiscordMessageAddressedToCharacter,
  type DiscordMessage,
} from "@shared/kernel/discord-message";
import type { DiscordUserDirectory } from "@modules/discord/application/discord-user-directory";
import type { DiscordChannelApi } from "@modules/discord/ports/discord-channel-api";
import type { SharedMemoryConversation } from "@modules/shared-memory/ports/shared-memory-conversation";
import type {
  ProactiveContext,
  ProactiveDeliveryOperations,
} from "@modules/proactivity/ports/proactive-operations";
import type { UserMemoryObserver } from "@modules/user-memory/ports/user-memory-observer";
import { renderFirstSpeakerUserMemory } from "@modules/user-memory/application/user-memory-context-renderer";
import type { UserMemoryStore } from "@modules/user-memory/ports/user-memory-store";
import type { DiscordChannelRuleStore } from "@modules/channel-access/ports/discord-channel-rule-store";
import {
  ownerAccessScope,
  PUBLIC_ACCESS_SCOPE,
  resolveConversationPrincipal,
  userAccessScope,
  type AccessScope,
} from "@shared/kernel/access";
import {
  serializeDiscordConversationKey,
  type DiscordConversationKey,
} from "@shared/kernel/discord-conversation-key";
import type { ChannelSessionManager } from "./channel-session-manager";
import type { InboxItemOutcome } from "./conversation-inbox";
import { SessionSpeakerTracker } from "../voice/session-speaker-tracker";
import {
  ConversationPacingTracker,
  formatSpontaneousReplyPacingGuidance,
} from "./conversation-pacing";

export interface DiscordMessageTurnProcessorDependencies {
  readonly sessionManager: ChannelSessionManager<DiscordConversationAgent>;
  readonly sessionSpeakers: SessionSpeakerTracker;
  readonly conversationPacing: ConversationPacingTracker;
  readonly logger: Logger;
  readonly accessPolicy?: DiscordAccessPolicy;
  readonly characterName?: string;
  readonly ownerUserId?: string;
  readonly discordUserDirectory?: DiscordUserDirectory;
  readonly channelApi: DiscordChannelApi;
  readonly sharedMemoryCoordinator?: SharedMemoryConversation;
  readonly channelRuleStore?: DiscordChannelRuleStore;
  readonly userMemoryCoordinator?: UserMemoryObserver;
  readonly userMemoryStore?: Pick<UserMemoryStore, "read">;
  readonly proactive?: ProactiveDeliveryOperations;
  readonly requestDmAccess?: (request: DiscordDmAccessRequest) => Promise<unknown>;
  readonly dmAccessMode?: DiscordDmAccess;
}

export class DiscordMessageTurnProcessor {
  constructor(private readonly deps: DiscordMessageTurnProcessorDependencies) {}

  async processMessage(message: DiscordMessage): Promise<InboxItemOutcome> {
    const conversationKey = discordConversationKey(message);
    const target = {
      guildId: message.guildId,
      channelId: message.parentChannelId ?? message.channelId,
      threadId: message.threadId,
      userId: message.author.id,
      userIsBot: message.author.bot,
    };
    const admission = this.deps.accessPolicy?.resolveAdmission(target);
    if (admission === "denied") {
      await this.requestDmAccess(message);
      return "done";
    }

    const bystander = admission === "bystander";
    const directMessage = admission === "dm";
    const admittedOwnerFeaturesAllowed =
      this.deps.accessPolicy?.canUseOwnerFeatures(target) ?? false;
    const linkedUser =
      admittedOwnerFeaturesAllowed || bystander || directMessage
        ? undefined
        : this.deps.accessPolicy?.resolveLinkedUser(target);
    const accessScope = directMessage
      ? userAccessScope(message.author.id)
      : (admittedOwnerFeaturesAllowed || bystander) && this.deps.ownerUserId
        ? ownerAccessScope(this.deps.ownerUserId)
        : linkedUser
          ? userAccessScope(linkedUser)
          : PUBLIC_ACCESS_SCOPE;
    const principal = resolveConversationPrincipal({
      accessScope,
      ownerUserId: this.deps.ownerUserId,
      ownerFeaturesAllowed: admittedOwnerFeaturesAllowed,
    });
    const ownerFeaturesAllowed = principal.ownerFeaturesAllowed;

    const logger = this.deps.logger.child({
      channelId: message.channelId,
      messageId: message.id,
    });
    const recordedOutcome = await this.recordedTurnOutcome(
      conversationKey,
      accessScope,
      message.id,
      logger,
      ownerFeaturesAllowed,
    );
    if (recordedOutcome) return recordedOutcome;

    this.deps.discordUserDirectory?.remember(message.author);
    if (message.replyTo?.author) {
      this.deps.discordUserDirectory?.remember(message.replyTo.author);
    }
    if (!bystander) await this.deps.userMemoryCoordinator?.observe(message);

    const startedAt = Date.now();
    logger.debug({ event: "discord_message_processing_started" }, "Processing Discord message");
    try {
      const messageTimestampMs = parseTimestampMs(message.occurredAt);
      const addressedToSelf = isDiscordMessageAddressedToCharacter(
        message,
        this.deps.characterName,
      );
      const pacing = this.deps.conversationPacing.evaluateIncoming(
        message.channelId,
        {
          addressedToSelf,
          fromBot: message.author.bot,
        },
        messageTimestampMs,
      );
      if (pacing.action === "suppress") {
        logger.debug(
          {
            event: "conversation_bot_reply_suppressed",
            channelId: message.channelId,
            messageId: message.id,
          },
          "Skipped Discord bot message after consecutive bot replies",
        );
        return "done";
      }

      await this.deps.sessionManager.runTurn(
        conversationKey,
        accessScope,
        async (agent, state) => {
          const memoryQuery = [
            message.author.displayName,
            message.content,
            message.replyTo?.content,
          ]
            .filter((part): part is string => typeof part === "string" && part.length > 0)
            .join("\n")
            .slice(0, 2_000);
          const recentConversation = agent.getRecentConversation?.(6) ?? [];
          const [userMemory, channelRule] = await Promise.all([
            bystander
              ? undefined
              : this.resolveFirstSpeakerMemory(
                  message,
                  state.sessionKey,
                  principal.hasPrivateScope,
                ),
            message.guildId
              ? this.deps.channelRuleStore?.get(message.guildId, message.channelId)
              : undefined,
          ]);
          const [sharedMemory, proactive] = await Promise.all([
            message.guildId
              ? this.deps.sharedMemoryCoordinator?.getContext(
                  {
                    channelId: message.parentChannelId ?? message.channelId,
                    guildId: message.guildId,
                    ...(message.threadId ? { threadId: message.threadId } : {}),
                  },
                  {
                    query: memoryQuery,
                    ...(recentConversation.length > 0 ? { recentConversation } : {}),
                    ...(message.images.length > 0
                      ? {
                          images: message.images.map(({ data, mimeType }) => ({
                            data,
                            mimeType,
                          })),
                        }
                      : {}),
                  },
                )
              : undefined,
            bystander
              ? undefined
              : this.resolveProactiveContext(message.channelId, accessScope, logger),
          ]);
          const isBotChannel =
            message.guildId !== undefined &&
            (this.deps.accessPolicy?.isBotChannel?.(target) ?? false);
          const locationAccess =
            message.guildId === undefined
              ? ownerFeaturesAllowed
                ? "owner direct message"
                : linkedUser
                  ? "linked user direct message"
                  : "direct message"
              : isBotChannel
                ? ownerFeaturesAllowed
                  ? "bot's own channel (owner access)"
                  : "bot's own channel (bystander speaker)"
                : ownerFeaturesAllowed
                  ? "owner channel"
                  : bystander
                    ? "owner channel (bystander speaker)"
                    : linkedUser
                      ? "linked user private channel"
                      : "public channel";
          const location = formatDiscordLocationContext(message, locationAccess);
          const sentBefore = agent.getSentMessageCount?.();
          await agent.promptMessage(message, {
            location,
            userMemory,
            sharedMemory,
            channelRule,
            ...(bystander || admission === "owner"
              ? { audience: bystander ? "bystander" : "owner" }
              : {}),
            ...(proactive?.preferences ? { proactivePreferences: proactive.preferences } : {}),
            ...(proactive?.waitingOn ? { waitingOn: proactive.waitingOn } : {}),
            ...(proactive?.pendingSignals ? { pendingSignals: proactive.pendingSignals } : {}),
            ...(pacing.action === "allow-with-caution"
              ? {
                  conversationPacing: formatSpontaneousReplyPacingGuidance(pacing.consecutiveCount),
                }
              : {}),
          });
          const sentAfter = agent.getSentMessageCount?.();
          this.deps.conversationPacing.recordOutcome(
            message.channelId,
            {
              addressedToSelf,
              sentReply:
                sentBefore !== undefined && sentAfter !== undefined && sentAfter > sentBefore,
              fromBot: message.author.bot,
            },
            messageTimestampMs,
          );
          await this.surfacePendingSignalsAfterReply(
            message.channelId,
            agent,
            proactive?.pendingSignalsToSurface,
            sentBefore,
            logger,
          );
          logger.debug(
            {
              durationMs: Date.now() - startedAt,
              event: "discord_message_processed",
            },
            "Processed Discord message",
          );
        },
        { channelName: message.channelName, ownerFeaturesAllowed },
      );
      return "done";
    } catch (error) {
      logger.error(
        {
          durationMs: Date.now() - startedAt,
          err: error,
          event: "discord_message_processing_failed",
        },
        "Failed to handle Discord message",
      );
      await this.deps.channelApi.sendMessage(
        message.channelId,
        "ごめん、今はうまく返答できないみたい。",
      );
      throw error;
    } finally {
      if (!ownerFeaturesAllowed && !bystander) {
        this.deps.sharedMemoryCoordinator?.enqueue(message);
      }
    }
  }
  private async requestDmAccess(message: DiscordMessage): Promise<void> {
    const requestDmAccess = this.deps.requestDmAccess;
    if (
      !requestDmAccess ||
      this.deps.dmAccessMode !== "approval" ||
      message.guildId !== undefined ||
      message.author.bot ||
      message.author.id === this.deps.ownerUserId
    ) {
      return;
    }

    try {
      await requestDmAccess({
        channelId: message.channelId,
        pendingChannelId: message.channelId,
        requesterUserId: message.author.id,
        ...(message.author.displayName ? { displayName: message.author.displayName } : {}),
      });
    } catch (error) {
      this.deps.logger.warn(
        {
          err: error,
          event: "discord_dm_access_request_failed",
          channelId: message.channelId,
          requesterUserId: message.author.id,
        },
        "Failed to request owner approval for a Discord direct message",
      );
    }
  }
  /**
   * Why: Reads the durable turn record before `runTurn`, because rotation disposes the
   * session that holds the marker for the previous attempt.
   */
  async recordedTurnOutcome(
    conversationKey: DiscordConversationKey,
    accessScope: AccessScope,
    eventId: string,
    logger: Logger,
    ownerFeaturesAllowed: boolean,
  ): Promise<InboxItemOutcome | undefined> {
    const { agent, progress } = await this.readTurnState(
      conversationKey,
      accessScope,
      eventId,
      ownerFeaturesAllowed,
    );
    if (progress === "completed") {
      logger.info(
        { conversationKey, event: "conversation_inbox_item_completed", eventId },
        "Skipped a conversation inbox item whose turn already completed",
      );
      return "done";
    }
    if (progress === "uncertain") {
      try {
        await agent.markInterrupted(eventId);
      } catch (error) {
        logger.warn(
          {
            err: error,
            conversationKey,
            event: "conversation_inbox_interrupted_note_failed",
            eventId,
          },
          "Failed to leave an interrupted-turn note in the session",
        );
      }
      logger.warn(
        { conversationKey, event: "conversation_inbox_item_interrupted", eventId },
        "Left a conversation inbox item interrupted because its turn has no decisive outcome",
      );
      return "interrupted";
    }
    return undefined;
  }

  private async readTurnState(
    conversationKey: DiscordConversationKey,
    accessScope: AccessScope,
    eventId: string,
    ownerFeaturesAllowed: boolean,
  ): Promise<{ readonly agent: DiscordConversationAgent; readonly progress: AgentTurnProgress }> {
    const state = await this.deps.sessionManager.ensureConversationState(
      conversationKey,
      Date.now(),
      accessScope,
      ownerFeaturesAllowed,
    );
    const agent = await this.deps.sessionManager.getAgent(conversationKey, state);
    return { agent, progress: agent.getTurnProgress(eventId) };
  }
  private async resolveProactiveContext(
    channelId: string,
    accessScope: AccessScope,
    logger: Logger,
  ): Promise<ProactiveContext | undefined> {
    const proactive = this.deps.proactive;
    if (!proactive) return undefined;

    try {
      return await proactive.getContext({ channelId, accessScope });
    } catch (error) {
      logger.warn(
        { err: error, event: "proactive_context_read_failed", channelId },
        "Failed to read proactive context",
      );
      return undefined;
    }
  }

  private async surfacePendingSignalsAfterReply(
    channelId: string,
    agent: DiscordConversationAgent,
    signals: ProactiveContext["pendingSignalsToSurface"],
    sentBefore: number | undefined,
    logger: Logger,
  ): Promise<void> {
    if (!signals || signals.length === 0) return;
    const replied =
      sentBefore === undefined || (agent.getSentMessageCount?.() ?? sentBefore) > sentBefore;
    if (!replied) return;

    try {
      await this.deps.proactive?.markPendingSignalsSurfaced(signals);
    } catch (error) {
      logger.warn(
        { err: error, event: "proactive_pending_signals_surface_failed", channelId },
        "Failed to mark pending signals as surfaced",
      );
    }
  }
  private async resolveFirstSpeakerMemory(
    message: DiscordMessage,
    sessionKey: string,
    fullReadHint: boolean,
  ): Promise<string | undefined> {
    const store = this.deps.userMemoryStore;
    if (!store || message.author.bot) return undefined;

    const conversation = serializeDiscordConversationKey({
      kind: "discord",
      channelId: message.channelId,
    });
    if (!this.deps.sessionSpeakers.observe(conversation, sessionKey, message.author.id)) {
      return undefined;
    }

    try {
      const memory = await store.read(message.author.id);
      return renderFirstSpeakerUserMemory(
        { username: message.author.username, displayName: message.author.displayName },
        memory,
        { fullReadHint },
      );
    } catch (error) {
      this.deps.logger.warn(
        {
          err: error,
          event: "user_memory_context_read_failed",
          userId: message.author.id,
        },
        "Failed to read user memory for a first message in a conversation",
      );
      return undefined;
    }
  }
}

function parseTimestampMs(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function discordConversationKey(message: DiscordMessage): DiscordConversationKey {
  return { kind: "discord", channelId: message.channelId };
}
