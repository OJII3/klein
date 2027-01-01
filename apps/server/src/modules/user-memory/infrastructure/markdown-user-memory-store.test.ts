import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { createTempDir } from "../../../testing/temp-dir";
import { renderUserMemory } from "../domain/markdown-user-memory-format";
import {
  MarkdownUserMemoryStore,
  USER_MEMORY_HISTORY_WRITE_LIMIT,
} from "./markdown-user-memory-store";

const userId = "123456789012345678";
const username = "alice";
const identity = { username, displayName: "Alice" } as const;

test("creates and reads a user memory markdown file by numeric user ID", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const store = new MarkdownUserMemoryStore(temp.path);

  assert.equal(await store.read(userId), undefined);

  const created = await store.update(userId, identity, {
    displayName: "Alice",
    nickname: "A",
    firstName: "Alice",
    lastName: "Smith",
    summary: "TypeScriptが好きなユーザー",
    impression: 10,
    facts: "- birthday: 2000-01-02",
    history: "- 2026-01-01: 初めて話した",
    inCommon: "- TypeScript",
    strengthening: "- 次は誕生日を祝う",
    recent: "- BunとTypeScriptに興味がある",
  });

  assert.equal(created.discordId, username);
  assert.equal(created.impression, 10);
  assert.deepEqual(await store.read(userId), created);

  const markdown = await readFile(join(temp.path, `${userId}.md`), "utf8");
  assert.match(markdown, /^---\ndiscord_id: "alice"\n/u);
  assert.match(markdown, /display_name: "Alice"/u);
  assert.match(markdown, /nickname: "A"/u);
  assert.match(markdown, /first_name: "Alice"/u);
  assert.match(markdown, /last_name: "Smith"/u);
  assert.match(markdown, /summary: "TypeScriptが好きなユーザー"/u);
  assert.match(markdown, /impression: 10/u);
  assert.match(markdown, /## Facts\n\n- birthday: 2000-01-02/u);
  assert.match(markdown, /## History\n\n- 2026-01-01: 初めて話した/u);
  assert.match(markdown, /## In common\n\n- TypeScript/u);
  assert.match(markdown, /## Strengthening\n\n- 次は誕生日を祝う/u);
  assert.match(markdown, /## Recent\n\n- BunとTypeScriptに興味がある/u);
});

test("ensures a user memory exists without overwriting an existing one", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const store = new MarkdownUserMemoryStore(temp.path);

  const created = await store.ensure(userId, identity);
  assert.equal(created.discordId, username);
  assert.equal(created.displayName, "Alice");
  assert.equal(created.summary, "");

  const updated = await store.update(userId, identity, { summary: "覚えておく" });
  const ensured = await store.ensure(userId, { username, displayName: "別の表示名" });

  assert.deepEqual(ensured, updated);
  assert.equal(ensured.displayName, "Alice");
  assert.equal(ensured.summary, "覚えておく");
});

test("updates only the provided fields and clamps impression", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const store = new MarkdownUserMemoryStore(temp.path);

  await store.update(userId, identity, {
    displayName: "Alice",
    nickname: "A",
    summary: "最初の要約",
    impression: 90,
    facts: "- birthday: 2000-01-02",
    history: "- 2026-01-01: 初めて話した",
    recent: "- TypeScriptに興味がある",
  });

  const updated = await store.update(userId, identity, {
    nickname: null,
    impressionDelta: 50,
    history: "- 2026-02-01: 二回目に話した",
    recent: "- Bunで開発している",
  });

  assert.equal(updated.displayName, "Alice");
  assert.equal(updated.nickname, undefined);
  assert.equal(updated.summary, "最初の要約");
  assert.equal(updated.impression, 100);
  assert.equal(updated.facts, "- birthday: 2000-01-02");
  assert.equal(updated.history, "- 2026-02-01: 二回目に話した");
  assert.equal(updated.inCommon, "なし");
  assert.equal(updated.strengthening, "なし");
  assert.equal(updated.recent, "- Bunで開発している");
});

test("keeps the numeric user ID as the file key when the username changes", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const store = new MarkdownUserMemoryStore(temp.path);

  await store.update(userId, identity, { displayName: "Alice", summary: "最初の要約" });
  const updated = await store.update(
    userId,
    { username: "@Alice_New", displayName: "Alice New" },
    { nickname: "A" },
  );

  assert.equal(updated.discordId, "alice_new");
  assert.equal(updated.summary, "最初の要約");
  assert.equal(updated.nickname, "A");
  assert.deepEqual(await store.read(userId), updated);
  await assert.rejects(readFile(join(temp.path, `${username}.md`), "utf8"));
});

test("uses default section contents for a new memory", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const store = new MarkdownUserMemoryStore(temp.path);

  const memory = await store.update(userId, identity, {});

  assert.equal(memory.displayName, "Alice");
  assert.equal(memory.facts, "不明");
  assert.equal(memory.history, "なし");
  assert.equal(memory.inCommon, "なし");
  assert.equal(memory.strengthening, "なし");
  assert.equal(memory.recent, "なし");
  assert.equal(memory.impression, 0);
  assert.equal(memory.summary, "");
});

test("keeps front matter values on one line", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const store = new MarkdownUserMemoryStore(temp.path);

  const memory = await store.update(userId, identity, {
    displayName: " Alice\nSmith ",
    nickname: "A\nB",
    summary: "一行目\n二行目",
  });

  assert.equal(memory.displayName, "Alice Smith");
  assert.equal(memory.nickname, "A B");
  assert.equal(memory.summary, "一行目 二行目");
  assert.deepEqual(await store.read(userId), memory);
});

test("fills display_name from the identity on first create", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const store = new MarkdownUserMemoryStore(temp.path);

  const memory = await store.update(
    userId,
    { username, displayName: "Alice From Discord" },
    { summary: "要約" },
  );

  assert.equal(memory.displayName, "Alice From Discord");
  assert.equal(memory.summary, "要約");
});

test("rejects invalid IDs, invalid usernames, and conflicting impression updates", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const store = new MarkdownUserMemoryStore(temp.path);

  await assert.rejects(store.read("../escape"), /Invalid Discord user ID/u);
  await assert.rejects(
    store.update(userId, { username: "../escape", displayName: "Alice" }, {}),
    /Invalid Discord username/u,
  );
  await assert.rejects(
    store.update(userId, identity, {
      displayName: "Alice",
      impression: 1,
      impressionDelta: 1,
    }),
    /either impression or impression_delta/u,
  );
});

test("parses a manually written memory file", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const store = new MarkdownUserMemoryStore(temp.path);
  const markdown = [
    "---",
    `discord_id: "${username}"`,
    "display_name: 'Alice'",
    'summary: "a: b"',
    "impression: 42",
    'updated_at: "2026-01-01T00:00:00.000Z"',
    "---",
    "",
    "## Facts",
    "",
    "- birthday: 2000-01-02",
    "",
    "## History",
    "",
    "- 2026-01-01: 初めて話した",
    "",
  ].join("\n");
  await writeFile(join(temp.path, `${userId}.md`), markdown, "utf8");

  const memory = await store.read(userId);
  assert.ok(memory);
  assert.equal(memory.discordId, username);
  assert.equal(memory.displayName, "Alice");
  assert.equal(memory.summary, "a: b");
  assert.equal(memory.impression, 42);
  assert.equal(memory.facts, "- birthday: 2000-01-02");
  assert.equal(memory.history, "- 2026-01-01: 初めて話した");
  assert.equal(memory.inCommon, "なし");
  assert.equal(memory.recent, "なし");
});

test("lists saved user memories and ignores unrelated files", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const store = new MarkdownUserMemoryStore(temp.path);

  await store.update(
    "111",
    { username: "alice", displayName: "Alice" },
    {
      impression: 12,
      summary: "ひとつ目",
    },
  );
  await writeFile(join(temp.path, "notes.txt"), "ignored", "utf8");
  await writeFile(join(temp.path, "not-a-user.md"), "ignored", "utf8");
  await writeFile(
    join(temp.path, "222.md"),
    [
      "---",
      'discord_id: "bob"',
      'display_name: "Bob"',
      'updated_at: "2030-01-01T00:00:00.000Z"',
      "---",
      "",
    ].join("\n"),
    "utf8",
  );

  const summaries = await store.list();
  assert.deepEqual(
    summaries.map((summary) => summary.userId),
    ["222", "111"],
  );
  assert.equal(summaries[0]?.displayName, "Bob");
  assert.equal(summaries[1]?.summary, "ひとつ目");
  assert.equal(summaries[1]?.impression, 12);

  const missing = new MarkdownUserMemoryStore(join(temp.path, "missing"));
  assert.deepEqual(await missing.list(), []);
});

test("deletes a saved user memory and reports when there was none", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const store = new MarkdownUserMemoryStore(temp.path);

  await store.update(userId, identity, { summary: "忘れてよい" });
  assert.equal(await store.delete(userId), true);
  assert.equal(await store.read(userId), undefined);
  assert.deepEqual(await store.list(), []);
  assert.equal(await store.delete(userId), false);
  await assert.rejects(store.delete("../escape"), /Invalid Discord user ID/u);
});

test("renders the documented section headings and front matter order", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const store = new MarkdownUserMemoryStore(temp.path);
  const memory = await store.update(userId, identity, {
    displayName: "Alice",
    summary: "要約",
  });

  assert.equal(
    renderUserMemory(memory),
    [
      "---",
      'discord_id: "alice"',
      'display_name: "Alice"',
      'summary: "要約"',
      "impression: 0",
      `updated_at: "${memory.updatedAt}"`,
      "---",
      "",
      "## Facts",
      "",
      "不明",
      "",
      "## History",
      "",
      "なし",
      "",
      "## In common",
      "",
      "なし",
      "",
      "## Strengthening",
      "",
      "なし",
      "",
      "## Recent",
      "",
      "なし",
      "",
    ].join("\n"),
  );
});

test("trims History to the newest 40 bullet entries on write", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const store = new MarkdownUserMemoryStore(temp.path);
  const history = Array.from(
    { length: 45 },
    (_, index) => `- 2026-01-01: entry ${String(index + 1).padStart(2, "0")}`,
  ).join("\n");

  const memory = await store.update(userId, identity, { history });
  const lines = memory.history.split("\n");

  assert.equal(USER_MEMORY_HISTORY_WRITE_LIMIT, 40);
  assert.equal(lines.length, 41);
  assert.equal(lines[0], "- (earlier history trimmed)");
  assert.match(lines[1] ?? "", /entry 06/u);
  assert.match(lines.at(-1) ?? "", /entry 45/u);
  assert.doesNotMatch(memory.history, /entry 05/u);
});
