import type { Logger } from "pino";

import type { AgentEvent } from "@shared/contracts/agent-event";
import type { WorkerControl, WorkerResult } from "@shared/contracts/worker-control";
import type { WorkerResultTranslator } from "@agents/core/worker-result-translator";
import type { DiscordConversationAgent } from "@agents/discord/discord-agent";
import type {
  DiscordAccessPolicy,
  DiscordDmAccess,
} from "@modules/discord/domain/discord-access-policy";
import type { DiscordDmAccessRequest } from "@modules/discord/domain/discord-dm-access-request";
import type { DiscordMessage } from "@modules/discord/domain/discord-message";
import type { DiscordOperatingStatus } from "./discord-operating-lifecycle";
import type { DiscordUserDirectory } from "@modules/discord/application/discord-user-directory";
import type { DiscordChannelApi } from "@modules/discord/ports/discord-channel-api";
import type { SharedMemoryConversation } from "@modules/shared-memory/ports/shared-memory-conversation";
import type { InitiativeWorkerResultHandler } from "@modules/initiative/ports/initiative-operations";
import type { ProactiveDeliveryOperations } from "@modules/proactivity/ports/proactive-operations";
import type { UserMemoryObserver } from "@modules/user-memory/ports/user-memory-observer";
import type { UserMemoryStore } from "@modules/user-memory/ports/user-memory-store";
import type { DiscordChannelRuleStore } from "@modules/discord/ports/discord-channel-rule-store";
import type { ScheduledTaskStore } from "@modules/scheduling/ports/scheduled-task-store";
import type { WatchCheckRunner } from "@modules/scheduling/ports/watch-check-runner";
import { parseAccessScope, PUBLIC_ACCESS_SCOPE, type AccessScope } from "@shared/kernel/access";
import type { TaskCoordinator } from "@shared/contracts/task-coordinator";
import type { ChannelSessionStateStore } from "@shared/contracts/channel-session-state";
import type { DiscordConversationKey } from "@shared/contracts/discord-conversation-key";
import { ChannelSessionManager } from "./channel-session-manager";
import type { ConversationInboxStore, InboxItem, InboxItemOutcome } from "./conversation-inbox";
import { ScheduledTaskDeliveryCoordinator } from "./scheduled-task-delivery-coordinator";
import type { ClosedWorker } from "./worker-agent-coordinator";
import { SessionSpeakerTracker } from "./session-speaker-tracker";
import { ConversationPacingTracker } from "./conversation-pacing";
import { AgentResultDelivery } from "./agent-coordinator-delivery";
import { DiscordMessageTurnProcessor } from "./agent-coordinator-message-processor";
import { WorkerResultTranslationService } from "./agent-coordinator-translation";

const MAX_INBOX_ATTEMPTS = 3;

export interface PromptAgentEventInput {
  readonly conversationKey: DiscordConversationKey;
  readonly accessScope: AccessScope;
  readonly event: AgentEvent;
}

export interface AgentCoordinatorDependencies {
  readonly channelApi: DiscordChannelApi;
  readonly accessPolicy?: DiscordAccessPolicy;
  readonly dmAccessMode?: DiscordDmAccess;
  readonly requestDmAccess?: (request: DiscordDmAccessRequest) => Promise<unknown>;
  readonly workers: WorkerControl;
  readonly characterName?: string;
  readonly ownerUserId?: string;
  readonly createDiscordAgent: (
    channelId: string,
    sessionKey: string,
    handoffContext?: string,
    accessScope?: string,
  ) => Promise<DiscordConversationAgent>;
  readonly discordUserDirectory?: DiscordUserDirectory;
  readonly channelSessionStateStore?: ChannelSessionStateStore;
  readonly channelRuleStore?: DiscordChannelRuleStore;
  readonly logger: Logger;
  readonly sharedMemoryCoordinator?: SharedMemoryConversation;
  readonly proactive?: ProactiveDeliveryOperations;
  readonly operatingState: Pick<DiscordOperatingStatus, "isActive">;
  readonly scheduledTaskStore?: ScheduledTaskStore;
  readonly userMemoryCoordinator?: UserMemoryObserver;
  readonly userMemoryStore?: Pick<UserMemoryStore, "read">;
  readonly initiative?: InitiativeWorkerResultHandler;
  readonly inbox: ConversationInboxStore;
  readonly watchCheckRunner: WatchCheckRunner;
  readonly taskCoordinator: TaskCoordinator;
  readonly workerResultTranslator?: WorkerResultTranslator;
  readonly workerResultTranslateTargetLanguage?: string;
}

export class AgentCoordinator {
  private readonly logger: Logger;
  private readonly sessionManager: ChannelSessionManager<DiscordConversationAgent>;
  private readonly sessionSpeakers = new SessionSpeakerTracker();
  private readonly conversationPacing = new ConversationPacingTracker();
  private readonly scheduledTaskDeliveryCoordinator: ScheduledTaskDeliveryCoordinator;
  private readonly resultDelivery: AgentResultDelivery;
  private readonly messageProcessor: DiscordMessageTurnProcessor;
  private drainsEnabled = false;

  constructor(private readonly dependencies: AgentCoordinatorDependencies) {
    this.logger = dependencies.logger.child({ component: "agent-coordinator" });

    this.sessionManager = new ChannelSessionManager({
      accessPolicy: dependencies.accessPolicy,
      channelSessionStateStore: dependencies.channelSessionStateStore,
      createAgent: (conversationKey, sessionKey, handoffContext, accessScope) =>
        dependencies.createDiscordAgent(
          conversationKey.channelId,
          sessionKey,
          handoffContext,
          accessScope,
        ),
      channelApi: dependencies.channelApi,
      logger: this.logger,
      ownerUserId: dependencies.ownerUserId,
    });
    this.scheduledTaskDeliveryCoordinator = new ScheduledTaskDeliveryCoordinator({
      accessPolicy: dependencies.accessPolicy,
      workers: dependencies.workers,
      channelApi: dependencies.channelApi,
      enqueueConversationEvent: (input) => this.enqueueConversationEvent(input),
      logger: this.logger,
      operatingState: dependencies.operatingState,
      ownerUserId: dependencies.ownerUserId,
      ...(dependencies.proactive ? { proactive: dependencies.proactive } : {}),
      scheduledTaskStore: dependencies.scheduledTaskStore,
      watchCheckRunner: dependencies.watchCheckRunner,
      taskCoordinator: dependencies.taskCoordinator,
    });
    this.resultDelivery = new AgentResultDelivery({
      sessionManager: this.sessionManager,
      operatingState: dependencies.operatingState,
      accessPolicy: dependencies.accessPolicy,
      channelApi: dependencies.channelApi,
      ownerUserId: dependencies.ownerUserId,
      logger: this.logger,
      initiative: dependencies.initiative,
      proactive: dependencies.proactive,
      taskCoordinator: dependencies.taskCoordinator,
      scheduledTaskDeliveryCoordinator: this.scheduledTaskDeliveryCoordinator,
      translation: new WorkerResultTranslationService({
        translator: dependencies.workerResultTranslator,
        targetLanguage: dependencies.workerResultTranslateTargetLanguage,
        logger: this.logger,
      }),
    });
    this.messageProcessor = new DiscordMessageTurnProcessor({
      sessionManager: this.sessionManager,
      sessionSpeakers: this.sessionSpeakers,
      conversationPacing: this.conversationPacing,
      logger: this.logger,
      accessPolicy: dependencies.accessPolicy,
      characterName: dependencies.characterName,
      ownerUserId: dependencies.ownerUserId,
      discordUserDirectory: dependencies.discordUserDirectory,
      channelApi: dependencies.channelApi,
      sharedMemoryCoordinator: dependencies.sharedMemoryCoordinator,
      channelRuleStore: dependencies.channelRuleStore,
      userMemoryCoordinator: dependencies.userMemoryCoordinator,
      userMemoryStore: dependencies.userMemoryStore,
      proactive: dependencies.proactive,
      requestDmAccess: dependencies.requestDmAccess,
      dmAccessMode: dependencies.dmAccessMode,
    });
  }

  async handleDiscordMessage(message: DiscordMessage): Promise<void> {
    const conversationKey = discordConversationKey(message);
    if (!(await this.enqueueDiscordMessage(message))) return;
    await this.drain(conversationKey);
  }

  async acceptDiscordMessage(message: DiscordMessage): Promise<void> {
    const conversationKey = discordConversationKey(message);
    if (!(await this.enqueueDiscordMessage(message))) return;
    if (!this.drainsEnabled) return;
    void this.drain(conversationKey).catch((error: unknown) => {
      this.logger.error(
        { err: error, event: "conversation_inbox_drain_failed", conversationKey },
        "Failed to drain a conversation inbox",
      );
    });
  }

  async rotateIdleChannels(): Promise<void> {
    await this.sessionManager.rotateIdleChannels();
  }

  async initialize(): Promise<void> {
    await this.sessionManager.initialize();
    await this.dependencies.inbox.recoverClaims();
    this.drainsEnabled = true;
    const conversations = await this.dependencies.inbox.listPendingConversations();
    await Promise.all(conversations.map((conversationKey) => this.drain(conversationKey)));
  }

  async deliverDueTasks(now = Date.now()): Promise<void> {
    await this.scheduledTaskDeliveryCoordinator.deliverDueTasks(now);
  }

  async promptEvent(input: PromptAgentEventInput): Promise<boolean>;
  async promptEvent(
    conversationKey: DiscordConversationKey,
    accessScope: AccessScope,
    event: AgentEvent,
  ): Promise<boolean>;
  async promptEvent(
    inputOrKey: PromptAgentEventInput | DiscordConversationKey,
    accessScope?: AccessScope,
    event?: AgentEvent,
  ): Promise<boolean> {
    if (isPromptAgentEventInput(inputOrKey)) {
      return this.enqueueConversationEvent(inputOrKey);
    }
    if (accessScope === undefined || event === undefined) {
      throw new TypeError("promptEvent requires a conversation key, access scope, and event");
    }
    return this.enqueueConversationEvent({ conversationKey: inputOrKey, accessScope, event });
  }

  async releaseWorkerSchedules(worker: ClosedWorker): Promise<void> {
    const accessScope = parseAccessScope(worker.accessScope);
    if (!accessScope) return;
    await this.scheduledTaskDeliveryCoordinator.releaseReminderWorker(
      worker.conversationKey.channelId,
      accessScope,
      worker.id,
    );
  }

  async deliverDueDigests(now = Date.now()): Promise<void> {
    await this.resultDelivery.deliverDueDigests(now);
  }

  async deliverWorkerResult(
    conversationKey: DiscordConversationKey,
    accessScope: AccessScope,
    result: WorkerResult,
  ): Promise<void> {
    await this.resultDelivery.deliverWorkerResult(conversationKey, accessScope, result);
  }

  async dispose(): Promise<void> {
    this.sessionSpeakers.clear();
    this.conversationPacing.clear();
    await this.sessionManager.dispose();
  }

  private async enqueueDiscordMessage(message: DiscordMessage): Promise<boolean> {
    if (!this.dependencies.operatingState.isActive()) return false;
    const conversationKey = discordConversationKey(message);
    this.sessionManager.recordInbound(conversationKey);
    return this.dependencies.inbox.enqueue({
      kind: "discord.message",
      id: message.id,
      conversationKey,
      enqueuedAt: new Date().toISOString(),
      message,
    });
  }

  /**
   * Why: Stores a conversation-bound event before its turn runs, so a crash after the
   * producer finishes does not lose the event. A duplicate id means an earlier
   * attempt already stored it, so no second drain starts.
   */
  private async enqueueConversationEvent(input: {
    readonly event: AgentEvent;
    readonly conversationKey: DiscordConversationKey;
    readonly accessScope: AccessScope;
  }): Promise<boolean> {
    const enqueued = await this.dependencies.inbox.enqueue({
      kind: "agent.event",
      id: input.event.id,
      conversationKey: input.conversationKey,
      accessScope: input.accessScope,
      enqueuedAt: new Date().toISOString(),
      event: input.event,
    });
    if (!enqueued) return false;
    void this.drain(input.conversationKey).catch((error: unknown) => {
      this.logger.error(
        {
          err: error,
          event: "scheduled_task_event_drain_failed",
          conversationKey: input.conversationKey,
          eventId: input.event.id,
        },
        "Failed to drain a conversation inbox for a scheduled task event",
      );
    });
    return true;
  }

  private drain(conversationKey: DiscordConversationKey): Promise<void> {
    return this.dependencies.taskCoordinator.run(() =>
      this.sessionManager.runForConversation(conversationKey, () =>
        this.drainConversation(conversationKey),
      ),
    );
  }

  private async drainConversation(conversationKey: DiscordConversationKey): Promise<void> {
    while (this.dependencies.operatingState.isActive()) {
      const item = await this.dependencies.inbox.claimNext(conversationKey);
      if (item === undefined) return;

      if (item.attempts > MAX_INBOX_ATTEMPTS) {
        await this.dependencies.inbox.finish(
          item,
          "interrupted",
          `Exceeded ${MAX_INBOX_ATTEMPTS} attempts without completing the turn`,
        );
        this.logger.warn(
          {
            attempts: item.attempts,
            conversationKey,
            event: "conversation_inbox_item_attempt_limit",
            itemId: item.id,
            itemKind: item.kind,
          },
          "Stopped retrying a conversation inbox item",
        );
        continue;
      }

      let outcome: InboxItemOutcome;
      try {
        outcome = await this.processItem(item);
      } catch (error) {
        await this.dependencies.inbox.finish(item, "failed", errorMessage(error));
        this.logger.error(
          {
            err: error,
            event: "conversation_inbox_item_failed",
            conversationKey,
            itemId: item.id,
            itemKind: item.kind,
          },
          "Failed to process a conversation inbox item",
        );
        continue;
      }
      await this.dependencies.inbox.finish(item, outcome);
    }
  }

  private processItem(item: InboxItem): Promise<InboxItemOutcome> {
    switch (item.kind) {
      case "discord.message":
        return this.messageProcessor.processMessage(item.message);
      case "agent.event":
        return this.processAgentEvent(item);
      default:
        return assertNever(item);
    }
  }

  private async processAgentEvent(
    item: Extract<InboxItem, { kind: "agent.event" }>,
  ): Promise<InboxItemOutcome> {
    const accessScope = item.accessScope ?? PUBLIC_ACCESS_SCOPE;
    const recordedOutcome = await this.messageProcessor.recordedTurnOutcome(
      item.conversationKey,
      accessScope,
      item.event.id,
      this.logger,
    );
    if (recordedOutcome) return recordedOutcome;

    await this.sessionManager.runTurn(item.conversationKey, accessScope, async (agent) => {
      await agent.promptEvent(item.event);
    });
    return "done";
  }
}

function isPromptAgentEventInput(
  value: PromptAgentEventInput | DiscordConversationKey,
): value is PromptAgentEventInput {
  return "event" in value;
}

function discordConversationKey(message: DiscordMessage): DiscordConversationKey {
  return { kind: "discord", channelId: message.channelId };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function assertNever(value: never): never {
  throw new Error(`Unsupported conversation inbox item: ${String(value)}`);
}
