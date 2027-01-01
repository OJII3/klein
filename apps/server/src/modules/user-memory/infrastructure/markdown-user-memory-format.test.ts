import assert from "node:assert/strict";
import test from "node:test";

import { hasUserMemoryContent, type UserMemory } from "../domain/user-memory";
import { parseUserMemory, renderUserMemory } from "../domain/markdown-user-memory-format";

function createMemory(overrides: Partial<UserMemory> = {}): UserMemory {
  return {
    discordId: "alice",
    displayName: "Alice",
    summary: "TypeScriptが好きなユーザー",
    impression: 10,
    updatedAt: "2026-01-01T00:00:00.000Z",
    facts: "- favorite: Bun",
    history: "- 2026-01-01: 初めて話した",
    inCommon: "- TypeScript",
    strengthening: "- 次は誕生日を祝う",
    recent: "- Bunで開発している",
    ...overrides,
  };
}

test("roundtrips every section including Recent", () => {
  const memory = createMemory();

  const rendered = renderUserMemory(memory);

  assert.match(rendered, /## Recent\n\n- Bunで開発している/u);
  assert.deepEqual(parseUserMemory(rendered), memory);
});

test("loads a legacy file without Recent using the default", () => {
  const legacy = [
    "---",
    'discord_id: "alice"',
    'display_name: "Alice"',
    'summary: "TypeScriptが好きなユーザー"',
    "impression: 10",
    'updated_at: "2026-01-01T00:00:00.000Z"',
    "---",
    "",
    "## Facts",
    "",
    "- favorite: Bun",
    "",
    "## History",
    "",
    "- 2026-01-01: 初めて話した",
    "",
    "## In common",
    "",
    "- TypeScript",
    "",
    "## Strengthening",
    "",
    "- 次は誕生日を祝う",
    "",
  ].join("\n");

  const memory = parseUserMemory(legacy);

  assert.equal(memory.recent, "なし");
  assert.equal(memory.facts, "- favorite: Bun");
  assert.match(renderUserMemory(memory), /## Recent\n\nなし/u);
});

test("counts only non-default Recent content as stored memory", () => {
  const memory = createMemory({
    summary: "",
    facts: "不明",
    history: "なし",
    inCommon: "なし",
    strengthening: "なし",
    recent: "なし",
  });

  assert.equal(hasUserMemoryContent(memory), false);
  assert.equal(hasUserMemoryContent({ ...memory, recent: "- Bunで開発している" }), true);
});
