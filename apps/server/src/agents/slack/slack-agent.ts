import type { ToolDefinition } from "@earendil-works/pi-coding-agent";

import type { AgentEvent } from "@shared/contracts/agent-event";
import type { AgentFactory, AgentToolContext } from "../core/agent-factory";
import type { AgentRuntime } from "../core/agent-runtime";
import type { AgentTurn } from "../core/agent-turn";
import type { ConversationAgent } from "../core/conversation-agent";
import type { SlackMessage } from "@modules/slack/domain/slack-message";
import { createSlackMessageAgentTurn } from "./slack-message-agent-turn";

export interface SlackAgentToolHooks {
  readonly onMessageSent: () => void;
}

export interface SlackAgentCreateOptions {
  readonly sessionKey?: string;
  readonly tools?: (
    context: AgentToolContext,
    hooks: SlackAgentToolHooks,
  ) => readonly ToolDefinition[];
}

export class SlackAgent implements ConversationAgent {
  private constructor(
    private readonly runtime: AgentRuntime,
    private readonly sentMessages: { count: number },
  ) {}

  static async create(
    agentFactory: AgentFactory,
    channelId: string,
    systemPrompt: string,
    options: SlackAgentCreateOptions = {},
  ): Promise<SlackAgent> {
    const sentMessages = { count: 0 };
    const runtime = await agentFactory.create(
      { systemPrompt },
      (toolContext) =>
        options.tools?.(toolContext, {
          onMessageSent: () => {
            sentMessages.count += 1;
          },
        }) ?? [],
      {
        role: { kind: "conversation" },
        sessionKey: options.sessionKey ?? `slack-channel:${channelId}`,
        ownerFeaturesAllowed: false,
      },
    );
    return new SlackAgent(runtime, sentMessages);
  }

  getSentMessageCount(): number {
    return this.sentMessages.count;
  }

  prompt(turn: AgentTurn): Promise<void> {
    return this.runtime.prompt(turn).then(() => undefined);
  }

  promptEvent(event: AgentEvent): Promise<void> {
    return this.prompt({ event, context: {} });
  }

  steer(turn: AgentTurn): Promise<void> {
    return (this.runtime.steer ? this.runtime.steer(turn) : this.runtime.prompt(turn)).then(
      () => undefined,
    );
  }

  promptMessage(message: SlackMessage): Promise<void> {
    return this.prompt(createSlackMessageAgentTurn(message));
  }

  compactForHandoff(): Promise<string> | undefined {
    return this.runtime.compactForHandoff?.();
  }

  isSessionBlocked(): boolean {
    return this.runtime.isSessionBlocked?.() ?? false;
  }

  dispose(): void {
    this.runtime.dispose();
  }
}
