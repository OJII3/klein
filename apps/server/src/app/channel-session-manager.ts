import type { Logger } from "pino";

import type { ConversationAgent } from "@agents/core/conversation-agent";
import type { DiscordChannelApi } from "@modules/discord/ports/discord-channel-api";
import type { DiscordAccessPolicy } from "@modules/discord/domain/discord-access-policy";
import { ownerAccessScope, PUBLIC_ACCESS_SCOPE } from "@shared/kernel/access";
import type {
  ChannelSessionState,
  ChannelSessionStateStore,
} from "@shared/contracts/channel-session-state";
import {
  serializeDiscordConversationKey,
  type DiscordConversationKey,
} from "@shared/contracts/discord-conversation-key";
import {
  CHANNEL_ROTATION_IDLE_MS,
  createDiscordConversationSessionKey,
  getChannelRotationBucket,
  isChannelRotationDue,
} from "./channel-session-state-store";

export interface ChannelSessionManagerDependencies<
  TAgent extends ConversationAgent = ConversationAgent,
> {
  readonly accessPolicy?: DiscordAccessPolicy;
  readonly channelSessionStateStore?: ChannelSessionStateStore;
  readonly createAgent: (
    conversationKey: DiscordConversationKey,
    sessionKey: string,
    handoffContext?: string,
    accessScope?: string,
  ) => Promise<TAgent>;
  readonly channelApi: DiscordChannelApi;
  readonly logger: Logger;
  readonly ownerUserId?: string;
}

export class ChannelSessionManager<TAgent extends ConversationAgent = ConversationAgent> {
  private readonly agents = new Map<string, Promise<TAgent>>();
  private readonly agentSessionKeys = new Map<string, string>();
  private readonly channelOperations = new Map<string, Promise<void>>();
  private readonly inMemoryChannelStates = new Map<string, ChannelSessionState>();
  private readonly latestInboundAt = new Map<string, number>();
  private rotationCheckRunning = false;

  constructor(private readonly dependencies: ChannelSessionManagerDependencies<TAgent>) {}

  recordInbound(conversationKey: DiscordConversationKey): void {
    this.latestInboundAt.set(serializeDiscordConversationKey(conversationKey), Date.now());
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
        if (state.accessScope?.startsWith("user:")) {
          const userId = state.accessScope.slice("user:".length);
          if (
            this.dependencies.accessPolicy.resolveLinkedUser({
              ...location,
              userId,
              userIsBot: false,
            }) !== userId
          ) {
            continue;
          }
        } else {
          if (!this.dependencies.accessPolicy.canReceive(target)) continue;
          const currentScope =
            this.dependencies.accessPolicy.canUseOwnerFeatures(target) &&
            this.dependencies.ownerUserId
              ? ownerAccessScope(this.dependencies.ownerUserId)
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
    const key = serializeDiscordConversationKey(conversationKey);
    const previous = this.channelOperations.get(key) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(operation);
    const tracked = current.then(
      () => undefined,
      () => undefined,
    );
    this.channelOperations.set(key, tracked);
    void tracked.finally(() => {
      if (this.channelOperations.get(key) === tracked) {
        this.channelOperations.delete(key);
      }
    });
    return current;
  }

  async runTurn(
    conversationKey: DiscordConversationKey,
    accessScope: string,
    turn: (agent: TAgent, state: ChannelSessionState) => Promise<void>,
    details: { readonly channelName?: string } = {},
  ): Promise<void> {
    const now = Date.now();
    let state: ChannelSessionState | undefined;

    try {
      state = await this.ensureConversationState(conversationKey, now, accessScope);
      let agent = await this.getAgent(conversationKey, state);
      if (agent.isSessionBlocked?.() === true) {
        state = await this.resetBlockedConversation(conversationKey, state, now, agent);
      } else {
        state = await this.rotateConversationIfDue(conversationKey, state, now);
      }
      agent = await this.getAgent(conversationKey, state);
      state = {
        ...state,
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
    await Promise.all(
      [...this.agents.values()].map(async (agentPromise) => {
        try {
          (await agentPromise).dispose();
        } catch (error) {
          this.dependencies.logger.warn(
            { err: error, event: "discord_agent_dispose_failed" },
            "Failed to dispose Discord agent",
          );
        }
      }),
    );
    this.agents.clear();
    this.agentSessionKeys.clear();
  }

  async ensureConversationState(
    conversationKey: DiscordConversationKey,
    now: number,
    accessScope?: string,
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
    if (existing && scopeMatches) return existing;

    const previousAgent = this.agents.get(key);
    if (previousAgent) (await previousAgent).dispose();
    this.agents.delete(key);
    this.agentSessionKeys.delete(key);

    const created: ChannelSessionState = {
      conversationKey,
      accessScope,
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

  saveConversationState(state: ChannelSessionState): Promise<void> {
    this.inMemoryChannelStates.set(serializeDiscordConversationKey(state.conversationKey), state);
    return this.dependencies.channelSessionStateStore?.save(state) ?? Promise.resolve();
  }

  getAgent(conversationKey: DiscordConversationKey, state: ChannelSessionState): Promise<TAgent> {
    const key = serializeDiscordConversationKey(conversationKey);
    const existing = this.agents.get(key);
    if (existing && this.agentSessionKeys.get(key) === state.sessionKey) return existing;
    if (existing) {
      void existing.then((agent) => agent.dispose()).catch(() => undefined);
      this.agents.delete(key);
      this.agentSessionKeys.delete(key);
    }

    const created = this.dependencies.createAgent(
      conversationKey,
      state.sessionKey,
      state.handoffContext,
      state.accessScope,
    );
    this.agents.set(key, created);
    this.agentSessionKeys.set(key, state.sessionKey);
    void created.catch(() => {
      if (this.agents.get(key) === created) {
        this.agents.delete(key);
        this.agentSessionKeys.delete(key);
      }
    });

    return created;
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
    await this.saveConversationState(nextState);
    agent.dispose();
    const key = serializeDiscordConversationKey(conversationKey);
    this.agents.delete(key);
    this.agentSessionKeys.delete(key);
    this.dependencies.logger.warn(
      { conversationKey, event: "channel_context_reset_after_provider_400" },
      "Reset the conversation context because the provider rejected the previous session with HTTP 400",
    );
    return nextState;
  }

  async rotateConversationIfDue(
    conversationKey: DiscordConversationKey,
    state: ChannelSessionState,
    now: number,
  ): Promise<ChannelSessionState> {
    if (!isChannelRotationDue(state, now)) return state;

    const agent = await this.getAgent(conversationKey, state);
    const compaction = agent.compactForHandoff();
    if (!compaction) return state;

    let handoffContext: string;
    try {
      handoffContext = (await compaction).trim();
    } catch (error) {
      this.dependencies.logger.warn(
        { conversationKey, err: error, event: "channel_context_compaction_failed" },
        "Failed to compact the conversation context",
      );
      return state;
    }

    if (!handoffContext) {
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
    agent.dispose();
    const key = serializeDiscordConversationKey(conversationKey);
    this.agents.delete(key);
    this.agentSessionKeys.delete(key);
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
