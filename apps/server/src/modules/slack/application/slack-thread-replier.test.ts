import assert from "node:assert/strict";
import test from "node:test";

import pino from "pino";

import type { SlackMessage } from "../domain/slack-message";
import type { SlackApi, SlackPostThreadReplyInput, SlackPostedMessage } from "../ports/slack-api";
import { SlackThreadReplier } from "./slack-thread-replier";

function createMessage(overrides: Partial<SlackMessage> = {}): SlackMessage {
  return {
    id: "1700000000.000100",
    channelId: "C1",
    channelType: "channel",
    occurredAt: "2023-11-14T22:13:20.100Z",
    author: { id: "U1", displayName: "User", bot: false },
    content: "hello",
    mentionsSelf: true,
    ...overrides,
  };
}

function createApi(inputs: SlackPostThreadReplyInput[]): Pick<SlackApi, "postThreadReply"> {
  return {
    async postThreadReply(input): Promise<SlackPostedMessage> {
      inputs.push(input);
      return { channelId: input.channelId, ts: "1700000000.000200" };
    },
  };
}

test("replies in the existing thread", async () => {
  const inputs: SlackPostThreadReplyInput[] = [];
  const replier = new SlackThreadReplier(createApi(inputs), pino({ level: "silent" }));

  await replier.reply(createMessage({ threadTs: "1700000000.000050" }), "thread reply");

  assert.deepEqual(inputs, [
    {
      channelId: "C1",
      threadTs: "1700000000.000050",
      text: "thread reply",
    },
  ]);
});

test("starts a thread on the message when it is not already in one", async () => {
  const inputs: SlackPostThreadReplyInput[] = [];
  const replier = new SlackThreadReplier(createApi(inputs), pino({ level: "silent" }));

  await replier.reply(createMessage(), "new thread reply");

  assert.equal(inputs[0]?.threadTs, "1700000000.000100");
});

test("replies to direct messages in a thread", async () => {
  const inputs: SlackPostThreadReplyInput[] = [];
  const replier = new SlackThreadReplier(createApi(inputs), pino({ level: "silent" }));

  await replier.reply(
    createMessage({ channelId: "D1", channelType: "im", mentionsSelf: false }),
    "dm reply",
  );

  assert.deepEqual(inputs, [
    {
      channelId: "D1",
      threadTs: "1700000000.000100",
      text: "dm reply",
    },
  ]);
});

test("does not send empty replies", async () => {
  const inputs: SlackPostThreadReplyInput[] = [];
  const replier = new SlackThreadReplier(createApi(inputs), pino({ level: "silent" }));

  const sent = await replier.reply(createMessage(), "   ");

  assert.equal(sent, undefined);
  assert.deepEqual(inputs, []);
});
