import assert from "node:assert/strict";
import test from "node:test";

import type { UserMemory } from "../domain/user-memory";
import {
  renderFirstSpeakerUserMemory,
  renderUserMemoryForContext,
} from "./user-memory-context-renderer";

const identity = { username: "alice", displayName: "Alice" } as const;

function createMemory(overrides: Partial<UserMemory> = {}): UserMemory {
  return {
    discordId: "alice",
    displayName: "Alice",
    summary: "",
    impression: 0,
    updatedAt: "2026-01-01T00:00:00.000Z",
    facts: "不明",
    history: "なし",
    inCommon: "なし",
    strengthening: "なし",
    recent: "なし",
    ...overrides,
  };
}

test("renders the stored memory of a known user with their name", () => {
  const context = renderFirstSpeakerUserMemory(
    identity,
    createMemory({ summary: "TypeScriptが好きなユーザー", facts: "- 好きなもの: Bun" }),
  );

  assert.match(context, /first message from Alice \(@alice\)/u);
  assert.match(context, /summary: "TypeScriptが好きなユーザー"/u);
  assert.match(context, /## Facts\n\n- 好きなもの: Bun/u);
});

test("treats a memory with only default sections as a first meeting", () => {
  const context = renderFirstSpeakerUserMemory(identity, createMemory());

  assert.match(context, /no stored memory of them yet/u);
  assert.match(context, /first meeting/u);
  assert.doesNotMatch(context, /## Facts/u);
});

test("treats a missing memory as a first meeting", () => {
  const context = renderFirstSpeakerUserMemory(identity, undefined);

  assert.match(context, /no stored memory of them yet/u);
});

test("counts a known profile name as stored memory", () => {
  const context = renderFirstSpeakerUserMemory(identity, createMemory({ nickname: "A" }));

  assert.doesNotMatch(context, /first meeting/u);
  assert.match(context, /nickname: "A"/u);
});

test("keeps the first speaker block within 2,000 characters for a very large memory", () => {
  const history = Array.from(
    { length: 1_000 },
    (_, index) => `- 2026-01-01: history entry ${String(index + 1).padStart(4, "0")}`,
  ).join("\n");
  const facts = Array.from(
    { length: 100 },
    (_, index) => `- fact-${String(index + 1).padStart(3, "0")}: ${"x".repeat(30)}`,
  ).join("\n");
  const memory = createMemory({
    summary: "s".repeat(1_000),
    facts,
    history,
    inCommon: Array.from({ length: 50 }, (_, index) => `- common ${index}`).join("\n"),
    strengthening: Array.from({ length: 50 }, (_, index) => `- strengthen ${index}`).join("\n"),
  });

  const context = renderFirstSpeakerUserMemory(identity, memory);
  const block = `<user-memory>\n${context}\n</user-memory>`;

  assert.ok(block.length <= 2_000, `block was ${block.length} characters`);
});

test("omits the full-read hint in the first speaker block when disabled", () => {
  const history = Array.from(
    { length: 100 },
    (_, index) => `- 2026-01-01: history entry ${String(index + 1).padStart(3, "0")}`,
  ).join("\n");
  const memory = createMemory({ history });

  const publicContext = renderFirstSpeakerUserMemory(identity, memory, { fullReadHint: false });
  const ownerContext = renderFirstSpeakerUserMemory(identity, memory, { fullReadHint: true });

  assert.match(publicContext, /earlier entries omitted/u);
  assert.doesNotMatch(publicContext, /user_memory_get/u);
  assert.match(ownerContext, /user_memory_get/u);
});

test("keeps the newest history entries and reports how many were omitted", () => {
  const history = Array.from(
    { length: 50 },
    (_, index) => `- 2026-01-01: unique-history-${String(index + 1).padStart(3, "0")}`,
  ).join("\n");

  const context = renderUserMemoryForContext(createMemory({ history }), { fullReadHint: true });

  assert.match(context, /unique-history-050/u);
  assert.doesNotMatch(context, /unique-history-001/u);
  assert.match(context, /- \(\d+ earlier entries omitted\)/u);
});

test("keeps facts from the start and reports how many were omitted", () => {
  const facts = Array.from(
    { length: 100 },
    (_, index) => `- unique-fact-${String(index + 1).padStart(3, "0")}: ${"x".repeat(20)}`,
  ).join("\n");

  const context = renderUserMemoryForContext(createMemory({ facts }), { fullReadHint: true });

  assert.match(context, /unique-fact-001/u);
  assert.doesNotMatch(context, /unique-fact-100/u);
  assert.match(context, /- \(\d+ more facts omitted\)/u);
});

test("omits the full-read hint when nothing was trimmed", () => {
  const context = renderUserMemoryForContext(
    createMemory({
      summary: "短い要約",
      facts: "- favorite: Bun",
      history: "- 2026-01-01: 初めて話した",
    }),
    { fullReadHint: true },
  );

  assert.doesNotMatch(context, /user_memory_get/u);
  assert.match(context, /## Facts\n\n- favorite: Bun/u);
});

test("shows the full-read hint only when trimming and the hint is enabled", () => {
  const history = Array.from(
    { length: 100 },
    (_, index) => `- 2026-01-01: history entry ${String(index + 1).padStart(3, "0")}`,
  ).join("\n");
  const memory = createMemory({ history });

  const withHint = renderUserMemoryForContext(memory, { fullReadHint: true });
  const withoutHint = renderUserMemoryForContext(memory, { fullReadHint: false });

  assert.equal(
    withHint.split("\n").at(-1),
    'Older entries are omitted. Use user_memory_get (via tool_search, discord_id "alice") to read the full memory when you need more detail.',
  );
  assert.doesNotMatch(withoutHint, /user_memory_get/u);
});

test("omits an empty summary and a zero impression", () => {
  const context = renderUserMemoryForContext(
    createMemory({ facts: "- favorite: Bun", summary: "", impression: 0 }),
    { fullReadHint: false },
  );

  assert.doesNotMatch(context, /^summary:/mu);
  assert.doesNotMatch(context, /^impression:/mu);
  assert.match(context, /## Facts\n\n- favorite: Bun/u);
});

test("keeps a non-empty summary and a non-zero impression", () => {
  const context = renderUserMemoryForContext(
    createMemory({ summary: "TypeScriptが好き", impression: 7 }),
    { fullReadHint: false },
  );

  assert.match(context, /summary: "TypeScriptが好き"/u);
  assert.match(context, /impression: 7/u);
});

test("renders a valid block for default-only sections without empty headings", () => {
  const context = renderUserMemoryForContext(createMemory(), { fullReadHint: false });
  const block = `<user-memory>\n${context}\n</user-memory>`;

  assert.match(block, /## Facts\n\n不明/u);
  assert.match(block, /## History\n\nなし/u);
  assert.match(block, /## In common\n\nなし/u);
  assert.match(block, /## Strengthening\n\nなし/u);
  assert.match(block, /## Recent\n\nなし/u);
  assert.doesNotMatch(block, /^##\s*$/mu);
  assert.doesNotMatch(block, /##\s+\n\n##/u);
});

test("keeps the Recent section in the budgeted projection", () => {
  const context = renderUserMemoryForContext(
    createMemory({
      facts: "- favorite: Bun",
      recent: "- TypeScriptに興味がある\n- Slack連携を検討中",
    }),
    { fullReadHint: false },
  );

  assert.match(context, /## Recent\n\n- TypeScriptに興味がある\n- Slack連携を検討中/u);
});

test("truncates a Recent section longer than its budget", () => {
  const recent = Array.from(
    { length: 20 },
    (_, index) => `- recent-${String(index + 1).padStart(2, "0")}: ${"y".repeat(40)}`,
  ).join("\n");

  const context = renderUserMemoryForContext(createMemory({ recent }), { fullReadHint: true });

  assert.match(context, /## Recent\n\n- recent-01/u);
  assert.doesNotMatch(context, /recent-20/u);
  assert.match(context, /user_memory_get/u);
});
