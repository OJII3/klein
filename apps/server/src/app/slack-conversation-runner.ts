import type { Logger } from "pino";

import type { ConversationAgent } from "@agents/core/conversation-agent";
import type { SlackMessage } from "@modules/slack/domain/slack-message";
import { slackConversationKey } from "@modules/slack/domain/slack-message";

interface SlackConversationAgent extends ConversationAgent {
  promptMessage(message: SlackMessage): Promise<void>;
}

export interface SlackReplyContext {
  message: SlackMessage;
  sessionKey?: string;
}

export interface SlackConversationRunnerOptions<TAgent extends SlackConversationAgent> {
  readonly createAgent: (context: SlackReplyContext) => Promise<TAgent>;
  readonly logger: Logger;
}

export class SlackConversationRunner<TAgent extends SlackConversationAgent> {
  private readonly agents = new Map<string, Promise<TAgent>>();
  private readonly contexts = new Map<string, SlackReplyContext>();
  private readonly queues = new Map<string, Promise<void>>();

  constructor(private readonly options: SlackConversationRunnerOptions<TAgent>) {}

  async handle(message: SlackMessage): Promise<void> {
    const key = slackConversationKey(message);
    const previous = this.queues.get(key) ?? Promise.resolve();
    const current = previous
      .catch(() => undefined)
      .then(async () => {
        let agent = await this.getAgent(key, message);
        if (agent.isSessionBlocked?.() === true) {
          this.options.logger.warn(
            { event: "slack_session_reset_after_provider_400" },
            "Reset the Slack conversation because the provider rejected the previous session with HTTP 400",
          );
          this.agents.delete(key);
          this.contexts.delete(key);
          agent.dispose();
          agent = await this.getAgent(
            key,
            message,
            `${slackConversationKey(message)}:reset:${Date.now()}`,
          );
        }
        await agent.promptMessage(message);
        return undefined;
      });
    const tracked = current.then(
      () => undefined,
      () => undefined,
    );
    this.queues.set(key, tracked);

    try {
      await current;
    } finally {
      if (this.queues.get(key) === tracked) this.queues.delete(key);
    }
  }

  async dispose(): Promise<void> {
    const agents = await Promise.allSettled(this.agents.values());
    for (const result of agents) {
      if (result.status === "fulfilled") result.value.dispose();
      else {
        this.options.logger.warn(
          { err: result.reason, event: "slack_agent_dispose_failed" },
          "Failed to dispose a Slack agent",
        );
      }
    }
    this.agents.clear();
    this.contexts.clear();
    this.queues.clear();
  }

  private getAgent(key: string, message: SlackMessage, sessionKey?: string): Promise<TAgent> {
    const existing = this.agents.get(key);
    const context = this.contexts.get(key);
    if (existing && context) {
      context.message = message;
      return existing;
    }

    const nextContext: SlackReplyContext = {
      message,
      ...(sessionKey ? { sessionKey } : {}),
    };
    this.contexts.set(key, nextContext);
    const created = this.options.createAgent(nextContext).catch((error: unknown) => {
      this.agents.delete(key);
      this.contexts.delete(key);
      throw error;
    });
    this.agents.set(key, created);
    return created;
  }
}
