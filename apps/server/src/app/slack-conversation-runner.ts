import type { Logger } from "pino";

import type { ConversationAgent } from "@agents/core/conversation-agent";
import type { SlackMessage } from "@modules/slack/domain/slack-message";
import { slackConversationKey } from "@modules/slack/domain/slack-message";
import { ConversationSessionRunner } from "./conversation-session-runner";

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
  private readonly sessions: ConversationSessionRunner<TAgent>;
  private readonly contexts = new Map<string, SlackReplyContext>();

  constructor(private readonly options: SlackConversationRunnerOptions<TAgent>) {
    this.sessions = new ConversationSessionRunner(options.logger);
  }

  handle(message: SlackMessage): Promise<void> {
    const key = slackConversationKey(message);
    return this.sessions.run(key, async () => {
      let agent = await this.getAgent(key, message);
      if (agent.isSessionBlocked?.() === true) {
        const resetSessionKey = `${key}:reset:${Date.now()}`;
        agent = await this.sessions.resetBlockedAgent(key, {
          agent,
          nextSessionKey: resetSessionKey,
          beforeDispose: () => {
            this.contexts.delete(key);
          },
          create: () => this.createAgent(key, message, resetSessionKey),
          log: {
            event: "slack_session_reset_after_provider_400",
            message:
              "Reset the Slack conversation because the provider rejected the previous session with HTTP 400",
          },
        });
      }
      await agent.promptMessage(message);
    });
  }

  async dispose(): Promise<void> {
    await this.sessions.disposeAll({
      failedEvent: "slack_agent_dispose_failed",
      failedMessage: "Failed to dispose a Slack agent",
    });
    this.contexts.clear();
  }

  private getAgent(key: string, message: SlackMessage, sessionKey?: string): Promise<TAgent> {
    const existingContext = this.contexts.get(key);
    if (existingContext) {
      existingContext.message = message;
      const existingSessionKey = existingContext.sessionKey ?? key;
      return this.sessions.getAgent(key, existingSessionKey, () =>
        this.createAgent(key, message, existingContext.sessionKey),
      );
    }
    const effectiveSessionKey = sessionKey ?? key;
    return this.sessions.getAgent(key, effectiveSessionKey, () =>
      this.createAgent(key, message, sessionKey),
    );
  }

  private createAgent(key: string, message: SlackMessage, sessionKey?: string): Promise<TAgent> {
    const context: SlackReplyContext = {
      message,
      ...(sessionKey ? { sessionKey } : {}),
    };
    this.contexts.set(key, context);
    return this.options.createAgent(context).catch((error: unknown) => {
      this.contexts.delete(key);
      throw error;
    });
  }
}
