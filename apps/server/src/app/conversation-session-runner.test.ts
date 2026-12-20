import assert from "node:assert/strict";
import test from "node:test";
import pino from "pino";

import type { ConversationAgent } from "@agents/core/conversation-agent";
import { ConversationSessionRunner } from "./conversation-session-runner";

class FakeConversationAgent implements ConversationAgent {
  readonly disposeEvents: string[];

  constructor(onDispose?: () => void) {
    this.disposeEvents = [];
    if (onDispose) {
      this.onDispose = onDispose;
    }
  }

  private readonly onDispose?: () => void;

  async prompt(): Promise<void> {}
  async promptEvent(): Promise<void> {}
  async steer(): Promise<void> {}
  compactForHandoff(): Promise<string> | undefined {
    return undefined;
  }
  dispose(): void {
    this.disposeEvents.push("disposed");
    this.onDispose?.();
  }
}

test("serializes operations per conversation and keeps other conversations independent", async () => {
  const runner = new ConversationSessionRunner<FakeConversationAgent>(pino({ level: "silent" }));
  const events: string[] = [];
  let releaseFirst!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });

  const first = runner.run("channel-a", async () => {
    events.push("a:first:start");
    await gate;
    events.push("a:first:end");
  });
  const second = runner.run("channel-a", async () => {
    events.push("a:second");
  });
  const other = runner.run("channel-b", async () => {
    events.push("b:first");
  });

  await other;
  assert.ok(events.includes("b:first"));
  assert.equal(events.includes("a:second"), false);

  releaseFirst();
  await Promise.all([first, second]);
  assert.deepEqual(
    events.filter((event) => event.startsWith("a:")),
    ["a:first:start", "a:first:end", "a:second"],
  );
});

test("continues a conversation queue after an operation fails", async () => {
  const runner = new ConversationSessionRunner<FakeConversationAgent>(pino({ level: "silent" }));
  const failure = new Error("operation failed");
  const events: string[] = [];

  await assert.rejects(
    runner.run("conversation", async () => {
      throw failure;
    }),
    failure,
  );
  await runner.run("conversation", async () => {
    events.push("next");
  });

  assert.deepEqual(events, ["next"]);
});

test("reuses an agent for the same session key and replaces it when the key changes", async () => {
  const runner = new ConversationSessionRunner<FakeConversationAgent>(pino({ level: "silent" }));
  const agents: FakeConversationAgent[] = [];
  const create = async (): Promise<FakeConversationAgent> => {
    const agent = new FakeConversationAgent();
    agents.push(agent);
    return agent;
  };

  const first = await runner.getAgent("conversation", "session-1", create);
  const same = await runner.getAgent("conversation", "session-1", create);
  assert.strictEqual(same, first);
  assert.equal(agents.length, 1);

  const replacement = await runner.getAgent("conversation", "session-2", create);
  assert.equal(agents.length, 2);
  assert.strictEqual(replacement, agents[1]);
  await Promise.resolve();
  assert.deepEqual(agents[0]?.disposeEvents, ["disposed"]);
  assert.deepEqual(agents[1]?.disposeEvents, []);
});

test("retries agent creation after a failed attempt", async () => {
  const runner = new ConversationSessionRunner<FakeConversationAgent>(pino({ level: "silent" }));
  const failure = new Error("creation failed");
  let attempts = 0;

  await assert.rejects(
    runner.getAgent("conversation", "session-1", async () => {
      attempts += 1;
      throw failure;
    }),
    failure,
  );

  const agent = await runner.getAgent("conversation", "session-1", async () => {
    attempts += 1;
    return new FakeConversationAgent();
  });

  assert.equal(attempts, 2);
  assert.ok(agent);
});

test("resets a blocked agent after running its cleanup and recreates it with the next session key", async () => {
  const runner = new ConversationSessionRunner<FakeConversationAgent>(pino({ level: "silent" }));
  const events: string[] = [];
  const oldAgent = new FakeConversationAgent(() => events.push("dispose"));
  const nextAgent = new FakeConversationAgent();

  const reset = await runner.resetBlockedAgent("conversation", {
    agent: oldAgent,
    nextSessionKey: "session:reset",
    beforeDispose: () => {
      events.push("before-dispose");
    },
    create: async () => {
      events.push("create");
      return nextAgent;
    },
    log: {
      event: "test_session_reset",
      message: "Reset the test session",
    },
  });

  assert.strictEqual(reset, nextAgent);
  assert.deepEqual(events, ["before-dispose", "dispose", "create"]);
  assert.strictEqual(
    await runner.getAgent("conversation", "session:reset", async () => {
      throw new Error("should reuse the reset agent");
    }),
    nextAgent,
  );
});

test("disposes all active agents and clears their cached sessions", async () => {
  const runner = new ConversationSessionRunner<FakeConversationAgent>(pino({ level: "silent" }));
  let disposeCalls = 0;
  const first = await runner.getAgent(
    "conversation",
    "session-1",
    async () =>
      new FakeConversationAgent(() => {
        disposeCalls += 1;
      }),
  );

  await runner.disposeAll({
    failedEvent: "test_agent_dispose_failed",
    failedMessage: "Failed to dispose test agent",
  });
  assert.equal(disposeCalls, 1);

  const next = await runner.getAgent(
    "conversation",
    "session-1",
    async () => new FakeConversationAgent(),
  );
  assert.notStrictEqual(next, first);
});
