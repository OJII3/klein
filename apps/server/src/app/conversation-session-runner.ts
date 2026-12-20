import type { Logger } from "pino";

import type { ConversationAgent } from "@agents/core/conversation-agent";

export interface ConversationAgentDisposalOptions {
  readonly failedEvent: string;
  readonly failedMessage: string;
}

export interface BlockedConversationAgentResetOptions<TAgent extends ConversationAgent> {
  readonly agent: TAgent;
  readonly beforeDispose?: () => Promise<void> | void;
  readonly log: {
    readonly event: string;
    readonly message: string;
    readonly fields?: Record<string, unknown>;
  };
}

export interface RecreateBlockedConversationAgentOptions<
  TAgent extends ConversationAgent,
> extends BlockedConversationAgentResetOptions<TAgent> {
  readonly nextSessionKey: string;
  readonly create: () => Promise<TAgent>;
}

export class ConversationSessionRunner<TAgent extends ConversationAgent> {
  private readonly agents = new Map<string, Promise<TAgent>>();
  private readonly sessionKeys = new Map<string, string>();
  private readonly operations = new Map<string, Promise<void>>();

  constructor(private readonly logger: Logger) {}

  run(conversationKey: string, operation: () => Promise<void>): Promise<void> {
    const previous = this.operations.get(conversationKey) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(operation);
    const tracked = current.then(
      () => undefined,
      () => undefined,
    );
    this.operations.set(conversationKey, tracked);
    void tracked.finally(() => {
      if (this.operations.get(conversationKey) === tracked) {
        this.operations.delete(conversationKey);
      }
    });
    return current;
  }

  getAgent(
    conversationKey: string,
    sessionKey: string,
    create: () => Promise<TAgent>,
  ): Promise<TAgent> {
    const existing = this.agents.get(conversationKey);
    if (existing && this.sessionKeys.get(conversationKey) === sessionKey) return existing;
    if (existing) {
      void existing.then((agent) => agent.dispose()).catch(() => undefined);
      this.agents.delete(conversationKey);
      this.sessionKeys.delete(conversationKey);
    }

    const created = create();
    this.agents.set(conversationKey, created);
    this.sessionKeys.set(conversationKey, sessionKey);
    void created.catch(() => {
      if (this.agents.get(conversationKey) === created) {
        this.agents.delete(conversationKey);
        this.sessionKeys.delete(conversationKey);
      }
    });

    return created;
  }

  async prepareBlockedAgentReset(
    conversationKey: string,
    options: BlockedConversationAgentResetOptions<TAgent>,
  ): Promise<void> {
    await options.beforeDispose?.();
    this.evictAgent(conversationKey, options.agent);
    this.logger.warn({ ...options.log.fields, event: options.log.event }, options.log.message);
  }

  async resetBlockedAgent(
    conversationKey: string,
    options: RecreateBlockedConversationAgentOptions<TAgent>,
  ): Promise<TAgent> {
    await this.prepareBlockedAgentReset(conversationKey, options);
    return this.getAgent(conversationKey, options.nextSessionKey, options.create);
  }

  evictAgent(conversationKey: string, agent: TAgent): void {
    this.agents.delete(conversationKey);
    this.sessionKeys.delete(conversationKey);
    agent.dispose();
  }

  async evictConversation(conversationKey: string): Promise<void> {
    const existing = this.agents.get(conversationKey);
    if (!existing) return;
    this.agents.delete(conversationKey);
    this.sessionKeys.delete(conversationKey);
    (await existing).dispose();
  }

  async disposeAll(options: ConversationAgentDisposalOptions): Promise<void> {
    await Promise.all(
      [...this.agents.values()].map(async (agentPromise) => {
        try {
          (await agentPromise).dispose();
        } catch (error) {
          this.logger.warn({ err: error, event: options.failedEvent }, options.failedMessage);
        }
      }),
    );
    this.agents.clear();
    this.sessionKeys.clear();
    this.operations.clear();
  }
}
