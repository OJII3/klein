import type { Logger } from "pino";

import type { ConversationAgent } from "@agents";
import type { DiscordChannelApi } from "@modules/discord";
import type { DiscordAccessPolicy } from "@modules/channel-access";
import {
  ownerAccessScope,
  parseAccessScope,
  PUBLIC_ACCESS_SCOPE,
  resolveConversationPrincipal,
} from "@shared/model/access";
import type { ChannelSessionState } from "@shared/model/conversation/channel-session-state";
import type { ChannelSessionStateStore } from "./ports/channel-session-state-store";
import type { DiscordConversationKey } from "@shared/model/discord/conversation-key";
import { serializeDiscordConversationKey } from "@modules/discord";
import {
  CHANNEL_ROTATION_IDLE_MS,
  createDiscordConversationSessionKey,
  getChannelRotationBucket,
  isChannelRotationDue,
} from "./channel-session-state-store";
import { ConversationSessionRunner } from "./conversation-session-runner";

export interface ChannelSessionManagerDependencies<
  TAgent extends ConversationAgent = ConversationAgent,
> {
  readonly accessPolicy?: DiscordAccessPolicy;
  readonly channelSessionStateStore?: ChannelSessionStateStore;
  readonly createAgent: (
    conversationKey: DiscordConversationKey,
    sessionKey: string,
    handoffContext: string | undefined,
    accessScope: string | undefined,
    ownerFeaturesAllowed: boolean,
  ) => Promise<TAgent>;
  readonly channelApi: DiscordChannelApi;
  readonly logger: Logger;
  readonly ownerUserId?: string;
}

export class ChannelSessionManager<TAgent extends ConversationAgent = ConversationAgent> {
  private readonly sessions: ConversationSessionRunner<TAgent>;
  private readonly inMemoryChannelStates = new Map<string, ChannelSessionState>();
  private readonly latestInboundAt = new Map<string, number>();
  private readonly rotationFailed = new Set<string>();
  private rotationCheckRunning = false;

  constructor(private readonly dependencies: ChannelSessionManagerDependencies<TAgent>) {
    this.sessions = new ConversationSessionRunner(dependencies.logger);
  }

  recordInbound(conversationKey: DiscordConversationKey): void {
    const key = serializeDiscordConversationKey(conversationKey);
    this.latestInboundAt.set(key, Date.now());
    this.rotationFailed.delete(key);
  }

  async initialize(): Promise<void> {
    const states = await this.dependencies.channelSessionStateStore?.list();
    for (const state of states ?? []) {
      const { conversationKey } = state;
      let channelName: string | undefined;
      if (this.dependencies.accessPolicy) {
        let location: Awaited<ReturnType<DiscordChannelApi["getChannelLocation"]>>;
        try {
          location = await this.dependencies.channelApi.getChannelLocation(
            conversationKey.channelId,
          );
        } catch (error) {
          this.dependencies.logger.warn(
            {
              channelId: conversationKey.channelId,
              err: error,
              event: "channel_agent_restore_failed",
            },
            "Failed to restore a saved Discord channel agent",
          );
          continue;
        }
        const target = {
          ...location,
          userId: this.dependencies.ownerUserId,
          userIsBot: false,
        };
        const accessScope = parseAccessScope(state.accessScope);
        if (accessScope) {
          if (!this.dependencies.accessPolicy.allowsAccessScope(location, accessScope)) continue;
        } else {
          if (!this.dependencies.accessPolicy.canReceive(target)) continue;
          const principal = resolveConversationPrincipal({
            ownerUserId: this.dependencies.ownerUserId,
            ownerFeaturesAllowed: this.dependencies.accessPolicy.canUseOwnerFeatures(target),
          });
          const currentScope =
            principal.ownerUserId !== undefined
              ? ownerAccessScope(principal.ownerUserId)
              : PUBLIC_ACCESS_SCOPE;
          if (state.accessScope !== currentScope) continue;
        }
        channelName = location.channelName;
      }
      const restored = channelName ? { ...state, channelName } : state;
      if (restored !== state) await this.saveConversationState(restored);
      await this.getAgent(conversationKey, restored);
    }
  }

  runForConversation(
    conversationKey: DiscordConversationKey,
    operation: () => Promise<void>,
  ): Promise<void> {
    return this.sessions.run(serializeDiscordConversationKey(conversationKey), operation);
  }

  async runTurn(
    conversationKey: DiscordConversationKey,
    accessScope: string,
    turn: (agent: TAgent, state: ChannelSessionState) => Promise<void>,
    details: { readonly channelName?: string; readonly ownerFeaturesAllowed?: boolean } = {},
  ): Promise<void> {
    const now = Date.now();
    let state: ChannelSessionState | undefined;

    try {
      state = await this.ensureConversationState(
        conversationKey,
        now,
        accessScope,
        details.ownerFeaturesAllowed,
      );
      let agent = await this.getAgent(conversationKey, state);
      if (agent.isSessionBlocked?.() === true) {
        state = await this.resetBlockedConversation(conversationKey, state, now, agent);
      } else {
        state = await this.rotateConversationIfDue(conversationKey, state, now);
      }
      agent = await this.getAgent(conversationKey, state);
      state = {
        ...state,
        ownerFeaturesAllowed: details.ownerFeaturesAllowed ?? state.ownerFeaturesAllowed ?? false,
        ...(details.channelName ? { channelName: details.channelName } : {}),
        handoffContext: undefined,
        hasActivitySinceRotation: true,
        lastActivityAt: now,
      };
      await this.saveConversationState(state);
      await turn(agent, state);
    } finally {
      if (state) {
        await this.saveConversationState({
          ...state,
          hasActivitySinceRotation: true,
          lastActivityAt: Date.now(),
        });
      }
    }
  }

  async rotateIdleChannels(): Promise<void> {
    if (this.rotationCheckRunning) return;
    this.rotationCheckRunning = true;

    try {
      await this.checkIdleChannels();
    } finally {
      this.rotationCheckRunning = false;
    }
  }

  async dispose(): Promise<void> {
    await this.sessions.disposeAll({
      failedEvent: "discord_agent_dispose_failed",
      failedMessage: "Failed to dispose Discord agent",
    });
  }

  async ensureConversationState(
    conversationKey: DiscordConversationKey,
    now: number,
    accessScope?: string,
    ownerFeaturesAllowed?: boolean,
  ): Promise<ChannelSessionState> {
    const key = serializeDiscordConversationKey(conversationKey);
    const rotationBucket = getChannelRotationBucket(now);
    const existing = this.dependencies.channelSessionStateStore
      ? await this.dependencies.channelSessionStateStore.getOrCreate(
          conversationKey,
          rotationBucket,
        )
      : this.inMemoryChannelStates.get(key);
    const scopeMatches =
      accessScope === undefined ||
      existing?.accessScope === accessScope ||
      (!this.dependencies.accessPolicy &&
        !existing?.accessScope &&
        accessScope === PUBLIC_ACCESS_SCOPE);
    const existingOwnerFeatures = existing?.ownerFeaturesAllowed === true;
    const ownerFeaturesMatch =
      ownerFeaturesAllowed === undefined || existingOwnerFeatures === ownerFeaturesAllowed;
    if (existing && scopeMatches && ownerFeaturesMatch) return existing;

    await this.sessions.evictConversation(key);
    this.rotationFailed.delete(key);

    const created: ChannelSessionState = {
      conversationKey,
      accessScope,
      ownerFeaturesAllowed: ownerFeaturesAllowed ?? existingOwnerFeatures,
      ...(existing?.channelName ? { channelName: existing.channelName } : {}),
      sessionKey: createDiscordConversationSessionKey(conversationKey, {
        accessScope,
        useAccessScope: !!this.dependencies.accessPolicy,
      }),
      lastActivityAt: null,
      lastRotationDate: rotationBucket,
      hasActivitySinceRotation: true,
    };
    await this.saveConversationState(created);
    return created;
  }

  async saveConversationState(state: ChannelSessionState): Promise<void> {
    await this.dependencies.channelSessionStateStore?.save(state);
    this.inMemoryChannelStates.set(serializeDiscordConversationKey(state.conversationKey), state);
  }

  getAgent(conversationKey: DiscordConversationKey, state: ChannelSessionState): Promise<TAgent> {
    const key = serializeDiscordConversationKey(conversationKey);
    return this.sessions.getAgent(key, state.sessionKey, () =>
      this.createAgent(conversationKey, state),
    );
  }

  private createAgent(
    conversationKey: DiscordConversationKey,
    state: ChannelSessionState,
  ): Promise<TAgent> {
    return this.dependencies.createAgent(
      conversationKey,
      state.sessionKey,
      state.handoffContext,
      state.accessScope,
      state.ownerFeaturesAllowed === true,
    );
  }

  private async resetBlockedConversation(
    conversationKey: DiscordConversationKey,
    state: ChannelSessionState,
    now: number,
    agent: TAgent,
  ): Promise<ChannelSessionState> {
    const rotationBucket = getChannelRotationBucket(now);
    const sessionKey = createDiscordConversationSessionKey(conversationKey, {
      accessScope: state.accessScope,
      useAccessScope: !!this.dependencies.accessPolicy,
      rotationBucket,
    });
    const nextState: ChannelSessionState = {
      ...state,
      handoffContext: undefined,
      sessionKey: `${sessionKey}:reset:${now}`,
      lastRotationDate: rotationBucket,
      hasActivitySinceRotation: false,
    };
    const key = serializeDiscordConversationKey(conversationKey);
    await this.sessions.prepareBlockedAgentReset(key, {
      agent,
      beforeDispose: () => this.saveConversationState(nextState),
      log: {
        event: "channel_context_reset_after_provider_400",
        message:
          "Reset the conversation context because the provider rejected the previous session with HTTP 400",
        fields: { conversationKey },
      },
    });
    return nextState;
  }

  async rotateConversationIfDue(
    conversationKey: DiscordConversationKey,
    state: ChannelSessionState,
    now: number,
  ): Promise<ChannelSessionState> {
    if (!isChannelRotationDue(state, now)) return state;
    const key = serializeDiscordConversationKey(conversationKey);
    if (this.rotationFailed.has(key)) return state;

    const agent = await this.getAgent(conversationKey, state);
    const compaction = agent.compactForHandoff();
    if (!compaction) {
      this.rotationFailed.add(key);
      return state;
    }

    let handoffContext: string;
    try {
      handoffContext = (await compaction).trim();
    } catch (error) {
      this.rotationFailed.add(key);
      this.dependencies.logger.warn(
        { conversationKey, err: error, event: "channel_context_compaction_failed" },
        "Failed to compact the conversation context",
      );
      return state;
    }

    if (!handoffContext) {
      this.rotationFailed.add(key);
      this.dependencies.logger.warn(
        { conversationKey, event: "channel_context_compaction_empty" },
        "Compaction produced an empty conversation handoff summary",
      );
      return state;
    }

    const rotationBucket = getChannelRotationBucket(now);
    const nextState: ChannelSessionState = {
      ...state,
      handoffContext,
      hasActivitySinceRotation: false,
      lastRotationDate: rotationBucket,
      sessionKey: createDiscordConversationSessionKey(conversationKey, {
        accessScope: state.accessScope,
        useAccessScope: !!this.dependencies.accessPolicy,
        rotationBucket,
      }),
    };
    await this.saveConversationState(nextState);
    this.rotationFailed.delete(key);
    this.sessions.evictAgent(serializeDiscordConversationKey(conversationKey), agent);
    this.dependencies.logger.info(
      { conversationKey, event: "channel_context_rotated", rotationBucket },
      "Rotated the conversation context",
    );
    return nextState;
  }

  private async checkIdleChannels(): Promise<void> {
    let conversations: readonly DiscordConversationKey[];
    try {
      conversations = this.dependencies.channelSessionStateStore
        ? (await this.dependencies.channelSessionStateStore.list()).map(
            (state) => state.conversationKey,
          )
        : [...this.inMemoryChannelStates.values()].map((state) => state.conversationKey);
    } catch (error) {
      this.dependencies.logger.error(
        { err: error, event: "channel_session_state_list_failed" },
        "Failed to list conversation session state",
      );
      return;
    }

    for (const conversationKey of conversations) {
      await this.runForConversation(conversationKey, async () => {
        try {
          const now = Date.now();
          const key = serializeDiscordConversationKey(conversationKey);
          const latestInboundAt = this.latestInboundAt.get(key);
          if (latestInboundAt && now - latestInboundAt < CHANNEL_ROTATION_IDLE_MS) return;
          const state = await this.ensureConversationState(conversationKey, now);
          await this.rotateConversationIfDue(conversationKey, state, now);
        } catch (error) {
          this.dependencies.logger.warn(
            { conversationKey, err: error, event: "channel_context_rotation_failed" },
            "Failed to rotate the conversation context",
          );
        }
      });
    }
  }
}
