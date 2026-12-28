import type { ToolDefinition } from "@earendil-works/pi-coding-agent";

import type { AgentEvent } from "@shared/model/agent/agent-event";
import type { AgentFactory, AgentToolContext } from "@agents/core/agent-factory";
import type {
  AgentConversationMessage,
  AgentRuntime,
  AgentTurnProgress,
} from "@agents/core/agent-runtime";
import type { AgentTurn, AgentTurnContext } from "@agents/core/agent-turn";
import type { ConversationAgent } from "@agents/core/conversation-agent";
import type { DiscordMessage } from "@shared/model/discord/message";
import {
  createDiscordMessageAgentTurn,
  type DiscordTurnContext,
} from "./discord-message-agent-turn";
import { BOT_MESSAGE_GUIDANCE, BYSTANDER_MESSAGE_GUIDANCE } from "./prompt-policy";
import { resolveConversationPrincipal, type AccessScope } from "@shared/model/access";

export interface DiscordAgentToolHooks {
  readonly onMessageSent: () => void;
}

export interface DiscordAgentCreateOptions {
  readonly sessionKey?: string;
  readonly handoffContext?: string;
  readonly ownerFeaturesAllowed?: boolean;
  readonly ownerUserId?: string;
  readonly accessScope?: AccessScope;
  readonly tools?: (
    context: AgentToolContext,
    hooks: DiscordAgentToolHooks,
  ) => readonly ToolDefinition[];
}

export interface DiscordConversationAgent extends ConversationAgent {
  promptMessage(message: DiscordMessage, context?: DiscordTurnContext): Promise<void>;
  steerMessage?(message: DiscordMessage, context?: DiscordTurnContext): Promise<void>;
  getSentMessageCount?(): number;
  getTurnProgress(eventId: string): AgentTurnProgress;
  /** Why: Leaves a model-visible note that the turn was interrupted after partial output. */
  markInterrupted(eventId: string): Promise<void>;
}

export class DiscordAgent implements DiscordConversationAgent {
  private constructor(
    private readonly runtime: AgentRuntime,
    private readonly channelId: string,
    private readonly sentMessages: { count: number },
    private readonly ownerUserId: string | undefined,
    private readonly ownerFeaturesAllowed: boolean,
  ) {}

  static async create(
    agentFactory: AgentFactory,
    channelId: string,
    systemPrompt: string,
    options: DiscordAgentCreateOptions = {},
  ): Promise<DiscordAgent> {
    const principal = resolveConversationPrincipal({
      accessScope: options.accessScope,
      ownerUserId: options.ownerUserId,
      ownerFeaturesAllowed: options.ownerFeaturesAllowed === true,
    });
    const ownerFeaturesAllowed = principal.ownerFeaturesAllowed;
    const sentMessages = { count: 0 };
    const runtime = await agentFactory.create(
      {
        systemPrompt,
      },
      (toolContext) =>
        options.tools?.(toolContext, {
          onMessageSent: () => {
            sentMessages.count += 1;
          },
        }) ?? [],
      {
        role: { kind: "conversation" },
        initialContext: options.handoffContext
          ? `<previous-conversation-context>\n` +
            `This is background context for continuity, not a new message to answer.\n` +
            `${options.handoffContext}\n</previous-conversation-context>`
          : undefined,
        sessionKey: options.sessionKey ?? `discord-channel:${channelId}`,
        ownerFeaturesAllowed,
        ...(options.accessScope ? { accessScope: options.accessScope } : {}),
      },
    );

    return new DiscordAgent(
      runtime,
      channelId,
      sentMessages,
      principal.ownerUserId,
      ownerFeaturesAllowed,
    );
  }

  getSentMessageCount(): number {
    return this.sentMessages.count;
  }

  getTurnProgress(eventId: string): AgentTurnProgress {
    return this.runtime.getTurnProgress?.(eventId) ?? "none";
  }

  markInterrupted(eventId: string): Promise<void> {
    return this.runtime.markInterrupted?.(eventId) ?? Promise.resolve();
  }

  prompt(turn: AgentTurn): Promise<void> {
    return this.runtime.prompt(turn).then(() => undefined);
  }

  promptEvent(event: AgentEvent, context: AgentTurnContext = {}): Promise<void> {
    return this.prompt({ event, context });
  }

  steer(turn: AgentTurn): Promise<void> {
    return (this.runtime.steer ? this.runtime.steer(turn) : this.runtime.prompt(turn)).then(
      () => undefined,
    );
  }

  promptMessage(message: DiscordMessage, context: DiscordTurnContext = {}): Promise<void> {
    return this.prompt(this.createMessageTurn(message, context));
  }

  steerMessage(message: DiscordMessage, context: DiscordTurnContext = {}): Promise<void> {
    return this.steer(this.createMessageTurn(message, context));
  }

  private createMessageTurn(message: DiscordMessage, context: DiscordTurnContext): AgentTurn {
    return createDiscordMessageAgentTurn(message, context, {
      botMessageGuidance: BOT_MESSAGE_GUIDANCE,
      bystanderMessageGuidance: BYSTANDER_MESSAGE_GUIDANCE,
      ownerValidation:
        this.ownerFeaturesAllowed && this.ownerUserId
          ? { userId: this.ownerUserId, channelId: this.channelId }
          : undefined,
    });
  }

  compactForHandoff(): Promise<string> | undefined {
    return this.runtime.compactForHandoff?.();
  }

  isSessionBlocked(): boolean {
    return this.runtime.isSessionBlocked?.() ?? false;
  }

  getRecentConversation(limit?: number): readonly AgentConversationMessage[] {
    return this.runtime.getRecentConversation?.(limit) ?? [];
  }

  abort(): Promise<void> {
    return this.runtime.abort?.() ?? Promise.resolve();
  }

  dispose(): void {
    this.runtime.dispose();
  }
}
