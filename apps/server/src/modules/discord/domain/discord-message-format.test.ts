import assert from "node:assert/strict";
import test from "node:test";

import type {
  DiscordChannelHistoryMessage,
  DiscordRole,
  DiscordUser,
} from "@shared/model/discord/message";

import {
  formatDiscordChannelHistoryMessage,
  formatDiscordMessage,
  formatDiscordReply,
  formatDiscordUser,
  isDiscordMessageAddressedToCharacter,
  resolveDiscordMentions,
  resolveDiscordUsernameMentions,
} from "./discord-message-format";

const user: DiscordUser = {
  bot: false,
  id: "123456789012345678",
  username: "satsuki",
  displayName: "さつき",
};

const bot: DiscordUser = {
  bot: true,
  id: "987654321098765432",
  username: "klein",
  displayName: "クライン",
};

const role: DiscordRole = {
  id: "111111111111111111",
  name: "開発チーム",
};

const aliceDotted: DiscordUser = {
  bot: false,
  id: "222222222222222222",
  username: "alice.b",
  displayName: "Alice B",
};

const aliceUnderscored: DiscordUser = {
  bot: false,
  id: "333333333333333333",
  username: "alice_b",
  displayName: "Alice B",
};

const displayNameAlice: DiscordUser = {
  bot: false,
  id: "444444444444444444",
  username: "satsuki2",
  displayName: "alice",
};

const mentionUsers: readonly DiscordUser[] = [
  user,
  bot,
  aliceDotted,
  aliceUnderscored,
  displayNameAlice,
];

function resolveMentionUser(username: string): DiscordUser | undefined {
  return mentionUsers.find(
    (candidate) => candidate.username.toLowerCase() === username.toLowerCase(),
  );
}

const historyMessage: DiscordChannelHistoryMessage = {
  attachments: [],
  author: user,
  channelId: "channel-123",
  content: "本文です",
  id: "message-456",
  occurredAt: "2026-10-14T09:30:42.123Z",
};

test("formats a Discord user with display name and username", () => {
  assert.equal(formatDiscordUser(user), "さつき (@satsuki)");
});

test("formats a Discord message with its reply context", () => {
  assert.equal(
    formatDiscordMessage({
      author: user,
      channelId: "channel-123",
      content: "本文です",
      id: "message-456",
      occurredAt: "2026-10-14T09:30:42.123Z",
      images: [],
      replyTo: {
        author: bot,
        content: "返信元",
        id: "message-123",
      },
    }),
    "↪ クライン: 返信元 ⟦message-123⟧\nさつき (@satsuki):\n本文です",
  );
});

test("does not duplicate a username used as the display name", () => {
  assert.equal(formatDiscordUser({ ...user, displayName: user.username }), "satsuki");
});

test("formats a reply reference with a display name and message id", () => {
  assert.equal(
    formatDiscordReply({
      author: user,
      content: "元のメッセージ\nの本文",
      id: "message-123",
    }),
    "↪ さつき: 元のメッセージ の本文 ⟦message-123⟧",
  );
});

test("truncates a reply reference preview", () => {
  const content = "あ".repeat(257);

  assert.equal(
    formatDiscordReply({ content, id: "message-123" }),
    `↪ unknown user: ${"あ".repeat(256)}… ⟦message-123⟧`,
  );
});

test("formats image attachment context without including image data", () => {
  assert.equal(
    formatDiscordMessage({
      author: user,
      channelId: "channel-123",
      content: "これを見て",
      id: "message-456",
      occurredAt: "2026-10-14T09:30:42.123Z",
      images: [
        {
          data: "c2VjcmV0",
          filename: "sample.png",
          id: "attachment-123",
          mimeType: "image/png",
        },
      ],
    }),
    "さつき (@satsuki):\nこれを見て\n[Attached images: sample.png]",
  );
});

test("formats an image-only message", () => {
  assert.equal(
    formatDiscordMessage({
      author: user,
      channelId: "channel-123",
      content: "",
      id: "message-456",
      occurredAt: "2026-10-14T09:30:42.123Z",
      images: [
        {
          data: "c2VjcmV0",
          filename: "sample.png",
          id: "attachment-123",
          mimeType: "image/png",
        },
      ],
    }),
    "さつき (@satsuki):\n(image only)\n[Attached images: sample.png]",
  );
});

test("formats a history message with its id, author, user id, and timestamp", () => {
  assert.equal(
    formatDiscordChannelHistoryMessage(historyMessage),
    "[message-456] 2026-10-14T09:30:42.123Z | さつき (@satsuki) | userId=123456789012345678\n本文です",
  );
});

test("formats history attachments with filenames and URLs", () => {
  assert.equal(
    formatDiscordChannelHistoryMessage({
      ...historyMessage,
      attachments: [
        { filename: "sample.png", url: "https://cdn.discordapp.com/attachments/sample.png" },
      ],
      content: "",
    }),
    "[message-456] 2026-10-14T09:30:42.123Z | さつき (@satsuki) | userId=123456789012345678\n" +
      "(no text)\n[Attachment: sample.png (https://cdn.discordapp.com/attachments/sample.png)]",
  );
});

test("truncates a long history body at 1500 characters by code point", () => {
  const text = formatDiscordChannelHistoryMessage({
    ...historyMessage,
    content: "あ".repeat(1_501),
  });

  assert.ok(text.endsWith(`${"あ".repeat(1_500)}… (truncated, 1501 chars total)`));
});

test("keeps a history body that is exactly at the limit intact", () => {
  const content = "あ".repeat(1_500);

  assert.ok(
    formatDiscordChannelHistoryMessage({ ...historyMessage, content }).endsWith(`\n${content}`),
  );
});

test("resolves user mentions without changing unrelated numbers", () => {
  assert.equal(
    resolveDiscordMentions(
      "こんにちは <@123456789012345678>。注文番号は123456です。<@!999999999999999999>",
      {
        user: (userId) => (userId === user.id ? user : undefined),
        role: () => undefined,
      },
    ),
    "こんにちは @さつき (@satsuki)。注文番号は123456です。<@!999999999999999999>",
  );
});

test("resolves bot mentions like any other user mention", () => {
  assert.equal(
    resolveDiscordMentions("<@987654321098765432> これを教えて", {
      user: (userId) => (userId === bot.id ? bot : undefined),
      role: () => undefined,
    }),
    "@クライン (@klein) これを教えて",
  );
});

test("resolves role mentions without changing unrelated numbers", () => {
  assert.equal(
    resolveDiscordMentions("<@&111111111111111111> の番号は123456です。<@&999999999999999999>", {
      user: () => undefined,
      role: (roleId) => (roleId === role.id ? role : undefined),
    }),
    "@開発チーム の番号は123456です。<@&999999999999999999>",
  );
});

test("resolves username mentions to user IDs", () => {
  const result = resolveDiscordUsernameMentions(
    "こんにちは @satsuki と @klein",
    resolveMentionUser,
  );

  assert.equal(result.content, "こんにちは <@123456789012345678> と <@987654321098765432>");
  assert.deepEqual(result.unresolvedUsernames, []);
});

test("resolves username mentions case-insensitively through the resolver", () => {
  const result = resolveDiscordUsernameMentions("@Satsuki @KLEIN", resolveMentionUser);

  assert.equal(result.content, "<@123456789012345678> <@987654321098765432>");
  assert.deepEqual(result.unresolvedUsernames, []);
});

test("keeps unknown handles literal and lists them once in encounter order", () => {
  const result = resolveDiscordUsernameMentions(
    "@nobody hi @nobody and @someone",
    resolveMentionUser,
  );

  assert.equal(result.content, "@nobody hi @nobody and @someone");
  assert.deepEqual(result.unresolvedUsernames, ["nobody", "someone"]);
});

test("does not resolve a display name as a username", () => {
  const result = resolveDiscordUsernameMentions("@alice さん", resolveMentionUser);

  assert.equal(result.content, "@alice さん");
  assert.deepEqual(result.unresolvedUsernames, ["alice"]);
});

test("preserves existing mention markup and everyone and here", () => {
  const result = resolveDiscordUsernameMentions(
    "<@123> <@!456> <@&789> @everyone @here @satsuki",
    resolveMentionUser,
  );

  assert.equal(
    result.content,
    "<@123> <@!456> <@&789> @everyone @here <@123456789012345678>",
  );
  assert.deepEqual(result.unresolvedUsernames, []);
});

test("does not resolve mentions in code, emails, URLs, escapes, or doubled at signs", () => {
  const result = resolveDiscordUsernameMentions(
    "`@satsuki` ``@satsuki`` ```\n@satsuki\n``` foo@satsuki.com " +
      "https://example.com/@satsuki \\@satsuki @@satsuki @satsuki",
    resolveMentionUser,
  );

  assert.equal(
    result.content,
    "`@satsuki` ``@satsuki`` ```\n@satsuki\n``` foo@satsuki.com " +
      "https://example.com/@satsuki \\@satsuki @@satsuki <@123456789012345678>",
  );
  assert.deepEqual(result.unresolvedUsernames, []);
});

test("keeps sentence and Japanese punctuation after a handle", () => {
  const result = resolveDiscordUsernameMentions(
    "@satsuki. @satsuki, @satsuki)) 「@satsuki」 @satsuki。 @satsuki、",
    resolveMentionUser,
  );

  assert.equal(
    result.content,
    "<@123456789012345678>. <@123456789012345678>, <@123456789012345678>)) " +
      "「<@123456789012345678>」 <@123456789012345678>。 <@123456789012345678>、",
  );
  assert.deepEqual(result.unresolvedUsernames, []);
});

test("resolves usernames containing dots and underscores", () => {
  const result = resolveDiscordUsernameMentions(
    "@alice.b と @alice_b。@alice.b.",
    resolveMentionUser,
  );

  assert.equal(
    result.content,
    "<@222222222222222222> と <@333333333333333333>。<@222222222222222222>.",
  );
  assert.deepEqual(result.unresolvedUsernames, []);
});

test("does not resolve a known prefix of a longer unknown handle", () => {
  const result = resolveDiscordUsernameMentions(
    "@satsukifoo @satsuki.b",
    resolveMentionUser,
  );

  assert.equal(result.content, "@satsukifoo @satsuki.b");
  assert.deepEqual(result.unresolvedUsernames, ["satsukifoo", "satsuki.b"]);
});

test("does not resolve a handle immediately after a slash", () => {
  const result = resolveDiscordUsernameMentions(
    "example.com/@satsuki",
    resolveMentionUser,
  );

  assert.equal(result.content, "example.com/@satsuki");
  assert.deepEqual(result.unresolvedUsernames, []);
});

test("detects whether a Discord message addresses the character", () => {
  assert.equal(
    isDiscordMessageAddressedToCharacter(
      { author: user, content: "独り言", guildId: "guild-1" },
      "クライン",
    ),
    false,
  );
  assert.equal(
    isDiscordMessageAddressedToCharacter(
      { author: user, content: "独り言", guildId: undefined },
      "クライン",
    ),
    true,
  );
  assert.equal(
    isDiscordMessageAddressedToCharacter(
      { author: user, content: "これ見て", guildId: "guild-1", mentionsSelf: true },
      "クライン",
    ),
    true,
  );
  assert.equal(
    isDiscordMessageAddressedToCharacter(
      { author: user, content: "クラインこれ見て", guildId: "guild-1" },
      "クライン",
    ),
    true,
  );
  assert.equal(
    isDiscordMessageAddressedToCharacter(
      { author: bot, content: "クラインこれ見て", guildId: "guild-1", mentionsSelf: true },
      "クライン",
    ),
    false,
  );
});
