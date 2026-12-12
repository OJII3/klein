import assert from "node:assert/strict";
import test from "node:test";

import pino from "pino";

import type { SlackMessage } from "@modules/slack/domain/slack-message";
import { SlackConversationRunner, type SlackReplyContext } from "./slack-conversation-runner";

class FakeSlackAgent {
  readonly prompts: SlackMessage[] = [];
  blocked = false;
  disposed = false;

  async promptMessage(message: SlackMessage): Promise<void> {
    this.prompts.push(message);
  }

  async prompt(): Promise<void> {}
  async promptEvent(): Promise<void> {}
  async steer(): Promise<void> {}
  compactForHandoff(): Promise<string> | undefined {
    return undefined;
  }
  isSessionBlocked(): boolean {
    return this.blocked;
  }
  dispose(): void {
    this.disposed = true;
  }
}

function createMessage(overrides: Partial<SlackMessage> = {}): SlackMessage {
  return {
    id: "1700000000.000100",
    channelId: "D1",
    channelType: "im",
    occurredAt: "2023-11-14T22:13:20.100Z",
    author: { id: "U1", bot: false },
    content: "hello",
    mentionsSelf: false,
    ...overrides,
  };
}

test("reuses a direct message agent and advances its reply target", async () => {
  const agents: FakeSlackAgent[] = [];
  const contexts: SlackReplyContext[] = [];
  const runner = new SlackConversationRunner<FakeSlackAgent>({
    logger: pino({ level: "silent" }),
    createAgent: async (context) => {
      contexts.push(context);
      const agent = new FakeSlackAgent();
      agents.push(agent);
      return agent;
    },
  });

  const first = createMessage();
  const second = createMessage({ id: "1700000000.000200", content: "again" });
  await runner.handle(first);
  await runner.handle(second);

  assert.equal(agents.length, 1);
  assert.deepEqual(agents[0]?.prompts, [first, second]);
  assert.equal(contexts[0]?.message, second);
});

test("recreates an agent whose session is blocked by provider HTTP 400", async () => {
  const agents: FakeSlackAgent[] = [];
  const contexts: SlackReplyContext[] = [];
  const runner = new SlackConversationRunner<FakeSlackAgent>({
    logger: pino({ level: "silent" }),
    createAgent: async (context) => {
      contexts.push(context);
      const agent = new FakeSlackAgent();
      agent.blocked = agents.length === 0;
      agents.push(agent);
      return agent;
    },
  });

  const message = createMessage();
  await runner.handle(message);

  assert.equal(agents.length, 2);
  assert.equal(agents[0]?.disposed, true);
  assert.equal(agents[0]?.prompts.length, 0);
  assert.deepEqual(agents[1]?.prompts, [message]);
  assert.match(contexts[1]?.sessionKey ?? "", /^slack-dm:D1:reset:\d+$/u);
});

test("keeps separate agents for separate channel threads", async () => {
  const agents: FakeSlackAgent[] = [];
  const runner = new SlackConversationRunner<FakeSlackAgent>({
    logger: pino({ level: "silent" }),
    createAgent: async () => {
      const agent = new FakeSlackAgent();
      agents.push(agent);
      return agent;
    },
  });

  await runner.handle(createMessage());
  await runner.handle(
    createMessage({ id: "1700000000.000200", channelId: "C1", channelType: "channel" }),
  );

  assert.equal(agents.length, 2);
});
