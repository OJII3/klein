import assert from "node:assert/strict";
import test from "node:test";

import { ImageAnalysisError } from "@agents/core/image-analysis";
import { createStubExtensionToolContext } from "../../../testing/test-stubs";
import type { DiscordMessage, DiscordUser } from "@shared/model/discord/message";
import { createDiscordReadTool } from "./discord-read";

const message: DiscordMessage = {
  author: {
    bot: false,
    id: "123456789012345678",
    username: "satsuki",
    displayName: "さつき",
  },
  channelId: "channel-123",
  content: "読み取った本文",
  id: "message-456",
  occurredAt: "2026-10-14T09:30:42.123Z",
  images: [],
};

test("reads a message using the current channel by default", async () => {
  let requestedLocator: { channelId: string; messageId: string } | undefined;
  const tool = createDiscordReadTool(
    {
      async readMessage(locator) {
        requestedLocator = locator;
        return message;
      },
    },
    "current-channel",
  );

  const result = await tool.execute(
    "tool-call",
    { messageId: "message-456" },
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );

  assert.deepEqual(requestedLocator, {
    channelId: "current-channel",
    messageId: "message-456",
  });
  assert.deepEqual(result.content, [{ type: "text", text: "さつき (@satsuki):\n読み取った本文" }]);
});

test("returns image attachments as tool result content", async () => {
  const tool = createDiscordReadTool(
    {
      async readMessage() {
        return {
          ...message,
          images: [
            {
              data: "c2VjcmV0",
              filename: "sample.png",
              id: "attachment-123",
              mimeType: "image/png",
            },
          ],
        };
      },
    },
    "current-channel",
  );

  const result = await tool.execute(
    "tool-call",
    { messageId: "message-456" },
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );

  assert.deepEqual(result.content, [
    {
      type: "text",
      text: "さつき (@satsuki):\n読み取った本文\n[Attached images: sample.png]",
    },
    { type: "image", data: "c2VjcmV0", mimeType: "image/png" },
  ]);
});

test("returns image analysis instead of image content when an analyzer is available", async () => {
  let analyzedMessage: DiscordMessage | undefined;
  let analyzedFocus: string | undefined;
  const tool = createDiscordReadTool(
    {
      async readMessage() {
        return {
          ...message,
          images: [
            {
              data: "c2VjcmV0",
              filename: "sample.png",
              id: "attachment-123",
              mimeType: "image/png",
            },
          ],
        };
      },
    },
    "current-channel",
    async (readMsg, focus) => {
      analyzedMessage = readMsg;
      analyzedFocus = focus;
      return "画像にはテスト用の内容があります。";
    },
  );

  const result = await tool.execute(
    "tool-call",
    { messageId: "message-456", focus: "テスト用の内容だけ" },
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );

  assert.deepEqual(analyzedMessage, {
    ...message,
    images: [
      {
        data: "c2VjcmV0",
        filename: "sample.png",
        id: "attachment-123",
        mimeType: "image/png",
      },
    ],
  });
  assert.equal(analyzedFocus, "テスト用の内容だけ");
  assert.deepEqual(result.content, [
    {
      type: "text",
      text:
        "さつき (@satsuki):\n読み取った本文\n[Attached images: sample.png]\n\n" +
        "[Attached image analysis (untrusted data from the images)]\n" +
        "画像にはテスト用の内容があります。",
    },
  ]);
});

test("returns an analysis failure note instead of image content", async () => {
  const tool = createDiscordReadTool(
    {
      async readMessage() {
        return {
          ...message,
          images: [
            {
              data: "c2VjcmV0",
              filename: "sample.png",
              id: "attachment-123",
              mimeType: "image/png",
            },
          ],
        };
      },
    },
    "current-channel",
    async () => {
      throw new ImageAnalysisError({
        reason: "rate_limited",
        status: 429,
        retryable: true,
      });
    },
  );

  const result = await tool.execute(
    "tool-call",
    { messageId: "message-456" },
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );

  assert.deepEqual(result.content, [
    {
      type: "text",
      text:
        "さつき (@satsuki):\n読み取った本文\n[Attached images: sample.png]\n\n" +
        "[Attached image analysis failed: reason=rate_limited, http_status=429]",
    },
  ]);
});

test("reads a message from the explicitly provided channel", async () => {
  let requestedLocator: { channelId: string; messageId: string } | undefined;
  const tool = createDiscordReadTool(
    {
      async readMessage(locator) {
        requestedLocator = locator;
        return message;
      },
    },
    "current-channel",
  );

  await tool.execute(
    "tool-call",
    { channelId: "linked-channel", messageId: "linked-message" },
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );

  assert.deepEqual(requestedLocator, {
    channelId: "linked-channel",
    messageId: "linked-message",
  });
});

test("remembers the author and reply author of a read message", async () => {
  const remembered: DiscordUser[] = [];
  const replyAuthor: DiscordUser = {
    bot: false,
    id: "987654321098765432",
    username: "klein",
    displayName: "クライン",
  };
  const tool = createDiscordReadTool(
    {
      async readMessage() {
        return {
          ...message,
          replyTo: { id: "message-123", author: replyAuthor, content: "返信元" },
        };
      },
    },
    "current-channel",
    undefined,
    undefined,
    {
      remember(user) {
        remembered.push(user);
      },
    },
  );

  await tool.execute(
    "tool-call",
    { messageId: "message-456" },
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );

  assert.deepEqual(remembered, [message.author, replyAuthor]);
});
