import assert from "node:assert/strict";
import test from "node:test";

import { createStubExtensionToolContext } from "@agents/testing/test-stubs";
import type { SlackThreadReplier } from "@modules/slack/application/slack-thread-replier";
import type { SlackMessage } from "@modules/slack/domain/slack-message";
import { createSlackSendTool } from "./slack-send";

const MESSAGE: SlackMessage = {
  id: "1700000000.000100",
  channelId: "C1",
  channelType: "channel",
  occurredAt: "2023-11-14T22:13:20.100Z",
  author: { id: "U1", bot: false },
  content: "hello",
  mentionsSelf: true,
};

test("sends the reply in the current Slack thread", async () => {
  let sent: { message: SlackMessage; text: string } | undefined;
  let notified = false;
  const replier: Pick<SlackThreadReplier, "reply"> = {
    async reply(message, text) {
      sent = { message, text };
      return { channelId: message.channelId, ts: "1700000000.000200" };
    },
  };
  const tool = createSlackSendTool(
    replier,
    () => MESSAGE,
    () => {
      notified = true;
    },
  );

  const result = await tool.execute(
    "tool-call",
    { content: "返信する本文" },
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );

  assert.deepEqual(sent, { message: MESSAGE, text: "返信する本文" });
  assert.equal(notified, true);
  assert.deepEqual(result.details, {
    channelId: "C1",
    messageTs: "1700000000.000200",
  });
  assert.deepEqual(result.content, [
    {
      type: "text",
      text: "The message was sent to Slack.\nSent content:\n返信する本文",
    },
  ]);
});

test("fails with a retry hint when Slack rejects the reply", async () => {
  const replier: Pick<SlackThreadReplier, "reply"> = {
    async reply() {
      return undefined;
    },
  };
  const tool = createSlackSendTool(replier, () => MESSAGE);

  await assert.rejects(
    tool.execute(
      "tool-call",
      { content: "返信する本文" },
      undefined,
      undefined,
      await createStubExtensionToolContext(),
    ),
    /Slack did not accept the reply/u,
  );
});
