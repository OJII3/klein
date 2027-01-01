import assert from "node:assert/strict";
import test, { mock } from "node:test";

import type { DiscordUserResolver } from "@modules/discord";
import type { DiscordUser } from "@shared/model/discord/message";
import { createStubExtensionToolContext } from "../../../testing/test-stubs";
import type { PromiseGuard } from "../../tools/promise-guard";
import { createDiscordSendTool } from "./discord-send";

const TYPING_INDICATOR_DELAY_MS = 1_000;

const satsuki: DiscordUser = {
  bot: false,
  id: "123456789012345678",
  username: "satsuki",
  displayName: "さつき",
};

const mentionResolver: DiscordUserResolver = {
  resolve(username) {
    return username.toLowerCase() === satsuki.username ? satsuki : undefined;
  },
};

function flushEventLoop(): Promise<void> {
  return new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

async function executeWithFakeTimers<T>(start: () => Promise<T>): Promise<T> {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const execution = start();
    await flushEventLoop();
    mock.timers.tick(TYPING_INDICATOR_DELAY_MS);
    return await execution;
  } finally {
    mock.timers.reset();
  }
}

test("returns the sent content in the tool result", async () => {
  let sentMessage: { channelId: string; content: string } | undefined;
  const tool = createDiscordSendTool(
    {
      async sendTyping() {},
      async sendMessage(channelId, content) {
        sentMessage = { channelId, content };
      },
    },
    "current-channel",
  );
  const context = await createStubExtensionToolContext();

  const result = await executeWithFakeTimers(() =>
    tool.execute("tool-call", { content: "送信する本文" }, undefined, undefined, context),
  );

  assert.deepEqual(sentMessage, {
    channelId: "current-channel",
    content: "送信する本文",
  });
  assert.deepEqual(result.content, [
    {
      type: "text",
      text: "The message was sent to Discord.\nSent content:\n送信する本文",
    },
  ]);
});

test("normalizes escaped line breaks before sending", async () => {
  let sentContent: string | undefined;
  let guardedContent: string | undefined;
  const guard: PromiseGuard = {
    async check(content) {
      guardedContent = content;
      return { action: "allow" };
    },
  };
  const tool = createDiscordSendTool(
    {
      async sendTyping() {},
      async sendMessage(_channelId, content) {
        sentContent = content;
      },
    },
    "current-channel",
    guard,
  );
  const context = await createStubExtensionToolContext();

  const result = await executeWithFakeTimers(() =>
    tool.execute(
      "tool-call",
      { content: "……勘違いしてた\\nごめん" },
      undefined,
      undefined,
      context,
    ),
  );

  assert.equal(guardedContent, "……勘違いしてた\nごめん");
  assert.equal(sentContent, "……勘違いしてた\nごめん");
  assert.deepEqual(result.content, [
    {
      type: "text",
      text: "The message was sent to Discord.\nSent content:\n……勘違いしてた\nごめん",
    },
  ]);
});

test("sends the message when typing fails", async () => {
  const calls: string[] = [];
  let sent = false;
  const tool = createDiscordSendTool(
    {
      async sendTyping(channelId) {
        calls.push(`typing:${channelId}`);
        throw new Error("typing failed");
      },
      async sendMessage(channelId, content) {
        sent = true;
        calls.push(`message:${channelId}:${content}`);
      },
    },
    "current-channel",
  );
  const context = await createStubExtensionToolContext();

  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const execution = tool.execute(
      "tool-call",
      { content: "送信する本文" },
      undefined,
      undefined,
      context,
    );
    await flushEventLoop();
    assert.equal(sent, true);

    const result = await execution;
    assert.deepEqual(calls, ["typing:current-channel", "message:current-channel:送信する本文"]);
    assert.deepEqual(result.content, [
      {
        type: "text",
        text: "The message was sent to Discord.\nSent content:\n送信する本文",
      },
    ]);
  } finally {
    mock.timers.reset();
  }
});

test("waits for the typing indicator to be visible before sending", async () => {
  const calls: string[] = [];
  let sent = false;
  const tool = createDiscordSendTool(
    {
      async sendTyping() {
        calls.push("typing");
      },
      async sendMessage() {
        sent = true;
        calls.push("message");
      },
    },
    "current-channel",
  );
  const context = await createStubExtensionToolContext();

  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const execution = tool.execute(
      "tool-call",
      { content: "送信する本文" },
      undefined,
      undefined,
      context,
    );
    await flushEventLoop();

    assert.deepEqual(calls, ["typing"]);
    assert.equal(sent, false);

    mock.timers.tick(999);
    await flushEventLoop();
    assert.deepEqual(calls, ["typing"]);
    assert.equal(sent, false);

    mock.timers.tick(1);
    await execution;
    assert.deepEqual(calls, ["typing", "message"]);
    assert.equal(sent, true);
  } finally {
    mock.timers.reset();
  }
});

test("records returned Discord message IDs in details", async () => {
  const tool = createDiscordSendTool(
    {
      async sendTyping() {},
      async sendMessage() {
        return ["msg-101", "msg-102"];
      },
    },
    "current-channel",
  );
  const context = await createStubExtensionToolContext();

  const result = await executeWithFakeTimers(() =>
    tool.execute("tool-call", { content: "分割メッセージ" }, undefined, undefined, context),
  );

  assert.deepEqual(result.details, {
    messageIds: ["msg-101", "msg-102"],
    content: "分割メッセージ",
  });
});

test("does not send a blocked promise", async () => {
  let sent = false;
  const guard: PromiseGuard = {
    async check() {
      return { action: "block", reason: "no-active-follow-up" };
    },
  };
  const tool = createDiscordSendTool(
    {
      async sendTyping() {},
      async sendMessage() {
        sent = true;
      },
    },
    "current-channel",
    guard,
  );

  await assert.rejects(
    tool.execute(
      "tool-call",
      { content: "後で報告します" },
      undefined,
      undefined,
      await createStubExtensionToolContext(),
    ),
    /promises a later report.*follow_up_create/u,
  );
  assert.equal(sent, false);
});

test("resolves @username mentions before the guard, send, and result", async () => {
  let guardedContent: string | undefined;
  let sentContent: string | undefined;
  const guard: PromiseGuard = {
    async check(content) {
      guardedContent = content;
      return { action: "allow" };
    },
  };
  const tool = createDiscordSendTool(
    {
      async sendTyping() {},
      async sendMessage(_channelId, content) {
        sentContent = content;
      },
    },
    "current-channel",
    guard,
    undefined,
    mentionResolver,
  );
  const context = await createStubExtensionToolContext();

  const result = await executeWithFakeTimers(() =>
    tool.execute("tool-call", { content: "@satsuki ありがとう" }, undefined, undefined, context),
  );

  const expected = "<@123456789012345678> ありがとう";
  assert.equal(guardedContent, expected);
  assert.equal(sentContent, expected);
  assert.deepEqual(result.content, [
    {
      type: "text",
      text: `The message was sent to Discord.\nSent content:\n${expected}`,
    },
  ]);
  assert.deepEqual(result.details, { content: expected });
});

test("appends a note when mentions stay plain text", async () => {
  let sentContent: string | undefined;
  const tool = createDiscordSendTool(
    {
      async sendTyping() {},
      async sendMessage(_channelId, content) {
        sentContent = content;
      },
    },
    "current-channel",
    undefined,
    undefined,
    mentionResolver,
  );
  const context = await createStubExtensionToolContext();

  const result = await executeWithFakeTimers(() =>
    tool.execute("tool-call", { content: "@unknown さん" }, undefined, undefined, context),
  );

  assert.equal(sentContent, "@unknown さん");
  assert.deepEqual(result.content, [
    {
      type: "text",
      text:
        "The message was sent to Discord.\nSent content:\n@unknown さん\n" +
        "Note: these handles stayed plain text because no known Discord username matched: @unknown. " +
        "Only exact usernames seen in messages resolve (case-sensitive), not display names; write the username exactly as shown and check the spelling.",
    },
  ]);
  assert.deepEqual(result.details, {
    content: "@unknown さん",
    unresolvedUsernames: ["unknown"],
  });
});
