import assert from "node:assert/strict";
import test from "node:test";

import { parseSlackDigest } from "./slack-digest";

function createDigest(overrides: Record<string, unknown> = {}): unknown {
  return {
    version: 1,
    postedAt: "2026-12-11T23:10:03+09:00",
    discordChannelId: "1201131534044901376",
    discordMessageId: "123456789012345678",
    items: [
      {
        channel: "とびだせb4の森",
        speaker: "Megu TOKINOYA",
        at: "12/11 23:10",
        quote: "明日の集合は10時です",
        read: "了解",
        action: "カレンダーに追加する",
      },
    ],
    ...overrides,
  };
}

test("accepts a complete digest", () => {
  const digest = parseSlackDigest(createDigest());
  assert.equal(digest.version, 1);
  assert.equal(digest.items.length, 1);
  assert.equal(digest.items[0]?.quote, "明日の集合は10時です");
  assert.equal(digest.items[0]?.action, "カレンダーに追加する");
});

test("accepts an empty item list and optional item fields", () => {
  assert.deepEqual(parseSlackDigest(createDigest({ items: [] })).items, []);
  const digest = parseSlackDigest(
    createDigest({
      items: [{ channel: "c", speaker: "s", at: "a", quote: "q" }],
    }),
  );
  assert.equal(digest.items[0]?.read, undefined);
  assert.equal(digest.items[0]?.action, undefined);
});

test("rejects a wrong version", () => {
  assert.throws(() => parseSlackDigest(createDigest({ version: 2 })), /version/u);
});

test("rejects an unparseable postedAt", () => {
  assert.throws(() => parseSlackDigest(createDigest({ postedAt: "yesterday" })), /postedAt/u);
  assert.throws(() => parseSlackDigest(createDigest({ postedAt: 1 })), /postedAt/u);
});

test("rejects malformed Discord ids", () => {
  assert.throws(
    () => parseSlackDigest(createDigest({ discordChannelId: "1201" })),
    /discordChannelId/u,
  );
  assert.throws(
    () => parseSlackDigest(createDigest({ discordMessageId: "abc-123-456-789" })),
    /discordMessageId/u,
  );
  assert.throws(
    () => parseSlackDigest(createDigest({ discordMessageId: 123 })),
    /discordMessageId/u,
  );
});

test("rejects malformed items", () => {
  assert.throws(() => parseSlackDigest(createDigest({ items: "none" })), /items/u);
  assert.throws(() => parseSlackDigest(createDigest({ items: [null] })), /items\[0\]/u);
  assert.throws(
    () =>
      parseSlackDigest(
        createDigest({ items: [{ channel: "c", speaker: "s", at: "a", quote: "" }] }),
      ),
    /items\[0\]\.quote/u,
  );
  assert.throws(
    () => parseSlackDigest(createDigest({ items: [{ channel: "c", speaker: "s", at: "a" }] })),
    /items\[0\]\.quote/u,
  );
  assert.throws(
    () =>
      parseSlackDigest(
        createDigest({
          items: [{ channel: "c", speaker: "s", at: "a", quote: "q", action: 1 }],
        }),
      ),
    /items\[0\]\.action/u,
  );
  assert.throws(
    () =>
      parseSlackDigest(
        createDigest({
          items: [{ channel: "c", speaker: "s", at: "a", quote: "q", read: false }],
        }),
      ),
    /items\[0\]\.read/u,
  );
});

test("rejects more than ten items", () => {
  const items = Array.from({ length: 11 }, (_, index) => ({
    channel: "c",
    speaker: "s",
    at: "a",
    quote: `q-${index}`,
  }));
  assert.throws(() => parseSlackDigest(createDigest({ items })), /at most 10/u);
});
