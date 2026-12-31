import assert from "node:assert/strict";
import test from "node:test";
import pino from "pino";

import type { ConversationAgent } from "@agents/core/conversation-agent";
import { createDiscordAccessPolicy } from "@modules/channel-access/domain/discord-access-policy";
import type { DiscordAccessPolicy } from "@modules/channel-access/domain/discord-access-policy";
import type { DiscordChannelApi } from "@modules/discord/ports/discord-channel-api";
import type { ChannelSessionState } from "@shared/model/conversation/channel-session-state";
import type { ChannelSessionStateStore } from "./ports/channel-session-state-store";
import type { DiscordConversationKey } from "@shared/model/discord/conversation-key";
import { getChannelRotationBucket } from "./channel-session-state-store";
import { ChannelSessionManager } from "./channel-session-manager";

function createHarness(
  initialState: ChannelSessionState,
  options: {
    readonly withAccessPolicy?: boolean;
    readonly blockedFirstAgent?: boolean;
    readonly accessPolicy?: DiscordAccessPolicy;
    readonly directMessage?: boolean;
    readonly compactFailures?: number;
  } = {},
) {
  const events: string[] = [];
  const createdScopes: (string | undefined)[] = [];
  const savedStates: ChannelSessionState[] = [];
  let storedState = initialState;
  let turnCompleted = false;
  let agentCount = 0;
  let compactAttempts = 0;
  const stateStore: ChannelSessionStateStore = {
    async getOrCreate() {
      events.push("resolve");
      return storedState;
    },
    async list() {
      return [storedState];
    },
    async listChannelNames() {
      return new Map();
    },
    async save(state) {
      savedStates.push(state);
      storedState = state;
      events.push(
        state.handoffContext
          ? "save:rotation"
          : turnCompleted
            ? "save:finally"
            : "save:before-turn",
      );
    },
  };
  const channelApi: DiscordChannelApi = {
    async sendTyping() {},
    async sendMessage() {},
    async sendChoices() {
      throw new Error("Unexpected choice send");
    },
    async sendAudio() {},
    async sendImage() {
      return [];
    },
    async readMessage() {
      throw new Error("Unexpected message read");
    },
    async readMessages() {
      throw new Error("Unexpected message list read");
    },
    async getChannelLocation(channelId) {
      return options.directMessage ? { channelId } : { guildId: "guild", channelId };
    },
    async getOrCreateDirectMessageChannel() {
      return undefined;
    },
  };
  const manager = new ChannelSessionManager({
    ...(options.accessPolicy
      ? { accessPolicy: options.accessPolicy }
      : options.withAccessPolicy
        ? {
            accessPolicy: createDiscordAccessPolicy(
              { default: "allow", directMessages: "allow" },
              "owner-1",
            ),
          }
        : {}),
    channelSessionStateStore: stateStore,
    createAgent: async (_conversationKey, sessionKey, handoffContext, accessScope) => {
      createdScopes.push(accessScope);
      const label = agentCount++ === 0 ? "old" : "new";
      events.push(`create:${label}`);
      assert.equal(
        handoffContext,
        label === "new" && options.blockedFirstAgent !== true ? "handoff summary" : undefined,
      );
      const agent: ConversationAgent = {
        async prompt() {},
        async promptEvent() {},
        async steer() {},
        compactForHandoff() {
          compactAttempts += 1;
          events.push(`compact:${label}`);
          if (compactAttempts <= (options.compactFailures ?? 0)) {
            return Promise.reject(new Error("compaction failed"));
          }
          return label === "old" ? Promise.resolve("handoff summary") : undefined;
        },
        isSessionBlocked() {
          return options.blockedFirstAgent === true && label === "old";
        },
        dispose() {
          events.push(`dispose:${label}`);
        },
      };
      assert.ok(sessionKey);
      return agent;
    },
    channelApi,
    logger: pino({ level: "silent" }),
  });

  return {
    compactAttempts: () => compactAttempts,
    createdScopes,
    events,
    manager,
    savedStates,
    completeTurn() {
      turnCompleted = true;
    },
  };
}

function createState(overrides: Partial<ChannelSessionState> = {}): ChannelSessionState {
  return {
    conversationKey: { kind: "discord", channelId: "channel-a" },
    accessScope: "public",
    sessionKey: "discord-channel:channel-a",
    lastActivityAt: null,
    lastRotationDate: getChannelRotationBucket(Date.now()),
    hasActivitySinceRotation: false,
    ...overrides,
  };
}

test("runTurn rotates, clears handoff, and saves state around the turn in order", async () => {
  const conversationKey: DiscordConversationKey = { kind: "discord", channelId: "channel-a" };
  const harness = createHarness(
    createState({
      lastActivityAt: Date.now() - 2 * 60 * 60 * 1_000,
      lastRotationDate: "2000-01-01",
      hasActivitySinceRotation: true,
    }),
  );
  const expectedSessionKey = `discord-channel:channel-a:rotation:${getChannelRotationBucket(Date.now())}`;

  try {
    await harness.manager.runTurn(conversationKey, "public", async (_agent, state) => {
      harness.events.push("turn");
      assert.equal(state.sessionKey, expectedSessionKey);
      assert.equal(state.handoffContext, undefined);
      assert.equal(state.hasActivitySinceRotation, true);
      assert.notEqual(state.lastActivityAt, null);
      harness.completeTurn();
    });

    assert.deepEqual(harness.events, [
      "resolve",
      "create:old",
      "compact:old",
      "save:rotation",
      "dispose:old",
      "create:new",
      "save:before-turn",
      "turn",
      "save:finally",
    ]);
    assert.equal(harness.savedStates[0]?.handoffContext, "handoff summary");
    assert.equal(harness.savedStates[1]?.handoffContext, undefined);
    assert.equal(harness.savedStates[2]?.sessionKey, expectedSessionKey);
  } finally {
    await harness.manager.dispose();
  }
});

test("runTurn resets a session blocked by provider HTTP 400 instead of failing every turn", async () => {
  const conversationKey: DiscordConversationKey = { kind: "discord", channelId: "channel-a" };
  const harness = createHarness(createState(), { blockedFirstAgent: true });

  try {
    await harness.manager.runTurn(conversationKey, "public", async (_agent, state) => {
      harness.events.push("turn");
      assert.equal(state.handoffContext, undefined);
      assert.match(state.sessionKey, /:reset:\d+$/u);
      harness.completeTurn();
    });

    assert.deepEqual(harness.events, [
      "resolve",
      "create:old",
      "save:before-turn",
      "dispose:old",
      "create:new",
      "save:before-turn",
      "turn",
      "save:finally",
    ]);
    assert.notEqual(harness.savedStates[0]?.sessionKey, "discord-channel:channel-a");
  } finally {
    await harness.manager.dispose();
  }
});

test("runTurn gives a linked user their own session scope", async () => {
  const harness = createHarness(createState(), { withAccessPolicy: true });

  try {
    await harness.manager.runTurn(
      { kind: "discord", channelId: "channel-a" },
      "user:456",
      async (_agent, state) => {
        assert.equal(state.accessScope, "user:456");
        assert.equal(state.sessionKey, "discord-channel:channel-a:user:456");
        harness.completeTurn();
      },
    );

    assert.equal(harness.createdScopes.at(-1), "user:456");
  } finally {
    await harness.manager.dispose();
  }
});

test("initialize restores an approved direct-message session", async () => {
  const harness = createHarness(createState({ accessScope: "user:user-456" }), {
    directMessage: true,
    accessPolicy: createDiscordAccessPolicy(
      { default: "deny", directMessages: "approval" },
      "owner-1",
      undefined,
      undefined,
      undefined,
      (userId) => (userId === "user-456" ? "allow" : undefined),
    ),
  });

  try {
    await harness.manager.initialize();
    assert.deepEqual(harness.createdScopes, ["user:user-456"]);
  } finally {
    await harness.manager.dispose();
  }
});

test("initialize drops a direct-message session whose user access was revoked", async () => {
  const harness = createHarness(createState({ accessScope: "user:user-456" }), {
    directMessage: true,
    accessPolicy: createDiscordAccessPolicy(
      { default: "deny", directMessages: "approval" },
      "owner-1",
      undefined,
      undefined,
      undefined,
      () => "deny",
    ),
  });

  try {
    await harness.manager.initialize();
    assert.deepEqual(harness.createdScopes, []);
  } finally {
    await harness.manager.dispose();
  }
});

test("runTurn persists the Discord channel name", async () => {
  const harness = createHarness(createState());

  try {
    await harness.manager.runTurn(
      { kind: "discord", channelId: "channel-a" },
      "public",
      async () => {
        harness.completeTurn();
      },
      { channelName: "general" },
    );

    assert.equal(harness.savedStates.at(-1)?.channelName, "general");
  } finally {
    await harness.manager.dispose();
  }
});

test("runTurn saves state after a failed turn", async () => {
  const harness = createHarness(createState());
  const failure = new Error("Turn failed");

  try {
    await assert.rejects(
      harness.manager.runTurn({ kind: "discord", channelId: "channel-a" }, "public", async () => {
        harness.events.push("turn");
        harness.completeTurn();
        throw failure;
      }),
      failure,
    );

    assert.deepEqual(harness.events, [
      "resolve",
      "create:old",
      "save:before-turn",
      "turn",
      "save:finally",
    ]);
    assert.equal(harness.savedStates.length, 2);
    assert.equal(harness.savedStates[1]?.hasActivitySinceRotation, true);
    assert.ok(harness.savedStates[1]?.lastActivityAt);
  } finally {
    await harness.manager.dispose();
  }
});

test("rotateConversationIfDue stops retrying a failed compaction until new inbound activity", async () => {
  const now = Date.now();
  const conversationKey: DiscordConversationKey = { kind: "discord", channelId: "channel-a" };
  const state = createState({
    lastActivityAt: now - 2 * 60 * 60 * 1_000,
    lastRotationDate: "2000-01-01",
    hasActivitySinceRotation: true,
  });
  const harness = createHarness(state, { compactFailures: 1 });

  try {
    const failed = await harness.manager.rotateConversationIfDue(conversationKey, state, now);
    assert.equal(failed, state);
    assert.equal(harness.compactAttempts(), 1);

    const afterFailure = await harness.manager.rotateConversationIfDue(
      conversationKey,
      state,
      now + 60 * 60 * 1_000,
    );
    assert.equal(afterFailure, state);
    assert.equal(harness.compactAttempts(), 1);

    harness.manager.recordInbound(conversationKey);
    const rotated = await harness.manager.rotateConversationIfDue(
      conversationKey,
      state,
      now + 60 * 60 * 1_000,
    );
    assert.notEqual(rotated, state);
    assert.equal(rotated.handoffContext, "handoff summary");
    assert.equal(harness.compactAttempts(), 2);
  } finally {
    await harness.manager.dispose();
  }
});
