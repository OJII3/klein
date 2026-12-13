import assert from "node:assert/strict";
import test from "node:test";

import type { SharedMemoryScope, SharedMemoryScopeState } from "../domain/shared-memory";
import {
  renderSharedMemoryContext,
  renderSharedMemoryContextForInjection,
} from "./shared-memory-context-renderer";

const TOTAL_MAX_CHARS = 1_200;

test("keeps the injected block within 1,200 characters for a very large memory", () => {
  const states: SharedMemoryScopeState[] = [
    createState({ type: "guild" }, createItems("guild-fact", 200), createItems("guild-pref", 200)),
    ...Array.from({ length: 5 }, (_, index) =>
      createState(
        { channelId: `channel-${index}`, type: "channel" },
        createItems(`channel-${index}-fact`, 100),
        createItems(`channel-${index}-pref`, 100),
      ),
    ),
    ...Array.from({ length: 5 }, (_, index) =>
      createState(
        { channelId: `channel-${index}`, threadId: `thread-${index}`, type: "thread" },
        createItems(`thread-${index}-fact`, 100),
        createItems(`thread-${index}-pref`, 100),
      ),
    ),
  ];

  const context = renderSharedMemoryContextForInjection(states);

  assert.ok(context);
  assert.match(context, /^# Shared Memory/u);
  assert.ok(context.length <= TOTAL_MAX_CHARS, `block was ${context.length} characters`);
});

test("uses leftover budget for a guild-only large memory", () => {
  const context = renderSharedMemoryContextForInjection([
    createState({ type: "guild" }, createItems("guild-fact", 50)),
  ]);

  assert.ok(context);
  assert.ok(context.length > 1_000, `block was ${context.length} characters`);
  assert.ok(context.length <= TOTAL_MAX_CHARS, `block was ${context.length} characters`);
});

test("truncates a single long item at a word boundary with an ellipsis", () => {
  const longFact = Array.from({ length: 200 }, (_, index) => `word-${index + 1}`).join(" ");
  const context = renderSharedMemoryContextForInjection([
    createState({ type: "guild" }, [longFact]),
  ]);

  assert.ok(context);
  const bullet = context.split("\n").find((line) => line.startsWith("- "));
  assert.ok(bullet);
  assert.ok(bullet.length <= 200, `bullet was ${bullet.length} characters`);
  assert.match(bullet, /word-1/u);
  assert.match(bullet, /…$/u);
  assert.doesNotMatch(bullet, /word-200/u);
});

test("keeps thread items before dropping guild and channel items", () => {
  const context = renderSharedMemoryContextForInjection([
    createState({ type: "guild" }, createItems("guild-fact", 20)),
    createState({ channelId: "channel-1", type: "channel" }, createItems("channel-fact", 20)),
    createState({ channelId: "channel-1", threadId: "thread-1", type: "thread" }, [
      "thread-fact-1",
      "thread-fact-2",
    ]),
  ]);

  assert.ok(context);
  const guild = renderScopeSection(context, "## Guild-wide");
  const channel = renderScopeSection(context, "## Channel (channel-1)");
  const thread = renderScopeSection(context, "## Thread (thread-1, channel channel-1)");

  assert.match(guild, /- \(\d+ more facts omitted\)/u);
  assert.match(channel, /- \(\d+ more facts omitted\)/u);
  assert.match(thread, /thread-fact-1/u);
  assert.match(thread, /thread-fact-2/u);
  assert.doesNotMatch(thread, /omitted/u);
  assert.ok(context.length <= TOTAL_MAX_CHARS, `block was ${context.length} characters`);
});

test("shows omitted markers only when a section was trimmed", () => {
  const untrimmed = renderSharedMemoryContextForInjection([
    createState({ type: "guild" }, ["短い事実"], ["短い好み"]),
  ]);
  const trimmed = renderSharedMemoryContextForInjection([
    createState({ type: "guild" }, createItems("guild-fact", 20)),
  ]);

  assert.ok(untrimmed);
  assert.ok(trimmed);
  assert.doesNotMatch(untrimmed, /omitted/u);
  assert.match(trimmed, /- \(\d+ more facts omitted\)/u);
  assert.doesNotMatch(trimmed, /preferences omitted/u);
});

test("trims preferences as well as facts", () => {
  const context = renderSharedMemoryContextForInjection([
    createState({ type: "guild" }, [], createItems("preference", 20)),
  ]);

  assert.ok(context);
  assert.match(context, /preference-001/u);
  assert.doesNotMatch(context, /preference-020/u);
  assert.match(context, /- \(\d+ more preferences omitted\)/u);
  assert.doesNotMatch(context, /### Facts/u);
});

test("keeps the curator render complete and unbounded for the same large memory", () => {
  const states = [
    createState({ type: "guild" }, createItems("guild-fact", 100), createItems("guild-pref", 100)),
    createState(
      { channelId: "channel-1", type: "channel" },
      createItems("channel-fact", 100),
      createItems("channel-pref", 100),
    ),
    createState(
      { channelId: "channel-1", threadId: "thread-1", type: "thread" },
      createItems("thread-fact", 100),
      createItems("thread-pref", 100),
    ),
  ];

  const context = renderSharedMemoryContext(states);

  assert.ok(context);
  assert.ok(context.length > TOTAL_MAX_CHARS);
  for (const prefix of [
    "guild-fact-100",
    "guild-pref-100",
    "channel-fact-100",
    "channel-pref-100",
    "thread-fact-100",
    "thread-pref-100",
  ]) {
    assert.match(context, new RegExp(prefix, "u"));
  }
  assert.doesNotMatch(context, /omitted/u);
});

function createState(
  scope: SharedMemoryScope,
  facts: readonly string[] = [],
  preferences: readonly string[] = [],
): SharedMemoryScopeState {
  return { memory: { facts, preferences }, scope };
}

function createItems(prefix: string, count: number): readonly string[] {
  return Array.from(
    { length: count },
    (_, index) => `${prefix}-${String(index + 1).padStart(3, "0")}: ${"x".repeat(80)}`,
  );
}

function renderScopeSection(context: string, heading: string): string {
  const start = context.indexOf(heading);
  if (start === -1) return "";
  const next = context.indexOf("\n## ", start + heading.length);
  return context.slice(start, next === -1 ? undefined : next);
}
