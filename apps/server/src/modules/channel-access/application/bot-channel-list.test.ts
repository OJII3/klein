import assert from "node:assert/strict";
import test from "node:test";

import type { DiscordChannelLink } from "../domain/discord-channel-link";
import { createBotChannelLister } from "./bot-channel-list";

function link(overrides: Partial<DiscordChannelLink>): DiscordChannelLink {
  return {
    guildId: "guild-1",
    channelId: "channel-1",
    userId: "bot-1",
    linkedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

test("lists the channels linked to the bot with names, deduplicated by thread", async () => {
  const listBotChannels = createBotChannelLister({
    linkStore: {
      listAllLinks: () => [
        link({ channelId: "channel-1" }),
        link({ channelId: "channel-1", threadId: "thread-1" }),
        link({ channelId: "channel-1", threadId: "thread-1" }),
        link({ channelId: "channel-2", userId: "someone-else" }),
      ],
    },
    getSelfUserId: () => "bot-1",
    getChannelLocation: async (channelId) => ({
      channelName: channelId === "thread-1" ? undefined : "general",
    }),
  });
  assert.deepEqual(await listBotChannels(), [
    { channelId: "channel-1", channelName: "general" },
    { channelId: "thread-1" },
  ]);
});

test("returns no channels before the bot user is known", async () => {
  const listBotChannels = createBotChannelLister({
    linkStore: { listAllLinks: () => [link({})] },
    getSelfUserId: () => undefined,
    getChannelLocation: async () => ({}),
  });
  assert.deepEqual(await listBotChannels(), []);
});

test("omits the name when the location lookup fails", async () => {
  const listBotChannels = createBotChannelLister({
    linkStore: { listAllLinks: () => [link({})] },
    getSelfUserId: () => "bot-1",
    getChannelLocation: async () => {
      throw new Error("not found");
    },
  });
  assert.deepEqual(await listBotChannels(), [{ channelId: "channel-1" }]);
});
