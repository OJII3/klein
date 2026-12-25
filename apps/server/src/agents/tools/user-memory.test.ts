import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

import { createStubExtensionToolContext } from "../../testing/test-stubs";
import { DiscordUserDirectory } from "@modules/discord/application/discord-user-directory";
import { FileDiscordUserStore } from "@modules/discord/infrastructure/file-discord-user-store";
import { MarkdownUserMemoryStore } from "@modules/user-memory/infrastructure/markdown-user-memory-store";
import { isRecord } from "@shared/kernel/type-guards";
import { createTempDir } from "../../testing/temp-dir";
import { createUserMemoryTools, type UserMemoryReadAccess } from "./user-memory";

const userId = "123456789012345678";
const username = "alice";

function textOf(result: { content: readonly unknown[] }): string {
  const block = result.content[0];
  return isRecord(block) && block.type === "text" && typeof block.text === "string"
    ? block.text
    : "";
}

function findTool(tools: ReturnType<typeof createUserMemoryTools>, name: string) {
  const tool = tools.find((candidate) => candidate.name === name);
  assert.ok(tool);
  return tool;
}

function createTools(tempPath: string, access?: UserMemoryReadAccess) {
  const store = new MarkdownUserMemoryStore(join(tempPath, "memory"));
  const users = new DiscordUserDirectory(
    new FileDiscordUserStore(join(tempPath, "discord-users.json")),
  );
  users.remember({
    bot: false,
    displayName: "Alice",
    id: userId,
    username,
  });
  users.remember({
    bot: false,
    displayName: "Bob",
    id: "987654321098765432",
    username: "bob",
  });
  const tools = createUserMemoryTools(store, users, access ?? { kind: "owner" });
  return {
    getTool: findTool(tools, "user_memory_get"),
    store,
    toolNames: tools.map((tool) => tool.name),
  };
}

test("gets user memory through the read-only tool", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const { getTool, store, toolNames } = createTools(temp.path);
  const ctx = await createStubExtensionToolContext();

  assert.deepEqual(toolNames, ["user_memory_get"]);

  const missing = await getTool.execute(
    "tool-call",
    { discord_id: username },
    undefined,
    undefined,
    ctx,
  );
  assert.match(textOf(missing), /No user memory/u);

  await store.update(
    userId,
    { username, displayName: "Alice" },
    {
      nickname: "A",
      summary: "TypeScriptが好きなユーザー",
      impression: 20,
      facts: "- birthday: 2000-01-02",
      history: "- 2026-01-01: 初めて話した",
      inCommon: "- TypeScript",
      strengthening: "- 次は誕生日を祝う",
    },
  );

  const got = await getTool.execute(
    "tool-call",
    { discord_id: "@Alice" },
    undefined,
    undefined,
    ctx,
  );
  const markdown = textOf(got);
  assert.match(markdown, /^---\ndiscord_id: "alice"/u);
  assert.match(markdown, /display_name: "Alice"/u);
  assert.match(markdown, /nickname: "A"/u);
  assert.match(markdown, /summary: "TypeScriptが好きなユーザー"/u);
  assert.match(markdown, /impression: 20/u);
  assert.match(markdown, /## Facts\n\n- birthday: 2000-01-02/u);
  assert.match(markdown, /## In common\n\n- TypeScript/u);
});

test("reports unknown users", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const { getTool } = createTools(temp.path);

  const missing = await getTool.execute(
    "tool-call",
    { discord_id: "unknown" },
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );
  assert.match(textOf(missing), /Discord user not found/u);
});

test("self-scoped reads allow only the requester's own memory", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const requesterId = userId;
  const { getTool, store } = createTools(temp.path, {
    kind: "self",
    requesterUserId: () => requesterId,
  });
  const ctx = await createStubExtensionToolContext();

  await store.update(
    userId,
    { username, displayName: "Alice" },
    {
      nickname: "A",
      summary: "Aliceの記憶",
      impression: 0,
      facts: "- favorite: Bun",
      history: "- 2026-01-01: 初めて話した",
      inCommon: "",
      strengthening: "",
    },
  );
  await store.update(
    "987654321098765432",
    { username: "bob", displayName: "Bob" },
    {
      nickname: "B",
      summary: "Bobの記憶",
      impression: 0,
      facts: "- favorite: Node",
      history: "- 2026-01-01: 初めて話した",
      inCommon: "",
      strengthening: "",
    },
  );

  const own = await getTool.execute(
    "tool-call",
    { discord_id: username },
    undefined,
    undefined,
    ctx,
  );
  assert.match(textOf(own), /Aliceの記憶/u);

  const other = await getTool.execute(
    "tool-call",
    { discord_id: "bob" },
    undefined,
    undefined,
    ctx,
  );
  assert.match(textOf(other), /only read the memory of the user currently talking to you/u);
  assert.doesNotMatch(textOf(other), /Bobの記憶/u);
});

test("self-scoped reads are denied when no requester is active", async () => {
  await using temp = await createTempDir("klein-user-memory-");
  const { getTool } = createTools(temp.path, {
    kind: "self",
    requesterUserId: () => undefined,
  });

  const denied = await getTool.execute(
    "tool-call",
    { discord_id: username },
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );
  assert.match(textOf(denied), /only available while replying to a user message/u);
});
