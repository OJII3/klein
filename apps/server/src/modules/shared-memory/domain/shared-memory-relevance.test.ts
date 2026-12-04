import assert from "node:assert/strict";
import test from "node:test";

import type { SharedMemoryScopeState } from "./shared-memory";
import {
  hasNgramTerms,
  ngramScore,
  rankSharedMemoryFacts,
  selectSharedMemoryFacts,
  sharedMemoryFactKey,
} from "./shared-memory-relevance";

test("detects whether a query has n-gram terms", () => {
  assert.equal(hasNgramTerms(""), false);
  assert.equal(hasNgramTerms("!!!"), false);
  assert.equal(hasNgramTerms("猫の話"), true);
  assert.equal(hasNgramTerms("shared memory"), true);
});

test("scores Japanese and English character bigram overlap", () => {
  assert.equal(ngramScore("猫が好き", "猫が好きです"), 1);
  assert.equal(ngramScore("shared memory", "shared memory filter"), 1);
  assert.equal(ngramScore("Ｍｅｍｏｒｙ", "memory"), 1);
  assert.equal(ngramScore("猫が好き", "宇宙旅行"), 0);
  assert.equal(ngramScore("!!!", "anything"), 0);
});

test("ranks by score, then scope specificity, then read order and fact index", () => {
  const states: readonly SharedMemoryScopeState[] = [
    {
      memory: { facts: ["猫の話は面白い", "猫の写真"], preferences: [] },
      scope: { type: "guild" },
    },
    {
      memory: { facts: ["猫の話"], preferences: [] },
      scope: { channelId: "channel-1", type: "channel" },
    },
    {
      memory: { facts: ["猫の話"], preferences: [] },
      scope: { channelId: "channel-1", threadId: "thread-1", type: "thread" },
    },
  ];

  assert.deepEqual(
    rankSharedMemoryFacts("猫の話", states).map(({ factIndex, scope, score }) => ({
      factIndex,
      scope: scope.type,
      score,
    })),
    [
      { factIndex: 0, scope: "thread", score: 1 },
      { factIndex: 0, scope: "channel", score: 1 },
      { factIndex: 0, scope: "guild", score: 1 },
      { factIndex: 1, scope: "guild", score: 0.5 },
    ],
  );
});

test("keeps preferences when only selected facts survive", () => {
  const scope = { type: "guild" } as const;
  const states: readonly SharedMemoryScopeState[] = [
    { memory: { facts: ["残す", "消す"], preferences: ["好み"] }, scope },
    {
      memory: { facts: ["残す"], preferences: [] },
      scope: { channelId: "channel-1", type: "channel" },
    },
  ];

  assert.deepEqual(selectSharedMemoryFacts(states, new Set([sharedMemoryFactKey(scope, 0)])), [
    { memory: { facts: ["残す"], preferences: ["好み"] }, scope },
    { memory: { facts: [], preferences: [] }, scope: { channelId: "channel-1", type: "channel" } },
  ]);
});
