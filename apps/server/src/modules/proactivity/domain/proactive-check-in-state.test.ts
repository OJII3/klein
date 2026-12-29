import assert from "node:assert/strict";

import { test } from "bun:test";

import {
  EMPTY_PROACTIVE_CHECK_IN_STATE,
  deliveredCheckInSlots,
  markProactiveCheckInDelivered,
  parseProactiveCheckInState,
} from "./proactive-check-in-state";

test("parses an empty or populated check-in state", () => {
  assert.deepEqual(
    parseProactiveCheckInState(EMPTY_PROACTIVE_CHECK_IN_STATE),
    EMPTY_PROACTIVE_CHECK_IN_STATE,
  );
  const stored = {
    version: 1,
    days: { "2026-11-20": ["09:00", "09:00", "21:00"], "2026-11-21": [] },
  };
  assert.deepEqual(parseProactiveCheckInState(stored), {
    version: 1,
    days: { "2026-11-20": ["09:00", "21:00"], "2026-11-21": [] },
  });
});

test("rejects malformed check-in states", () => {
  const invalid = /Check-in state is invalid\./u;
  assert.throws(() => parseProactiveCheckInState(null), invalid);
  assert.throws(() => parseProactiveCheckInState({ version: 2, days: {} }), invalid);
  assert.throws(() => parseProactiveCheckInState({ version: 1, days: [] }), invalid);
  assert.throws(
    () => parseProactiveCheckInState({ version: 1, days: { "2026-11-20": "09:00" } }),
    invalid,
  );
  assert.throws(
    () => parseProactiveCheckInState({ version: 1, days: { "2026-2-3": [] } }),
    invalid,
  );
  assert.throws(
    () => parseProactiveCheckInState({ version: 1, days: { "2026-02-30": [] } }),
    invalid,
  );
  assert.throws(
    () => parseProactiveCheckInState({ version: 1, days: { "2026-11-20": ["24:00"] } }),
    invalid,
  );
  assert.throws(
    () => parseProactiveCheckInState({ version: 1, days: { "2026-11-20": ["9:00"] } }),
    invalid,
  );
  assert.throws(
    () => parseProactiveCheckInState({ version: 1, days: { "2026-11-20": ["x09:00"] } }),
    invalid,
  );
  assert.throws(
    () => parseProactiveCheckInState({ version: 1, days: { "2026-11-20": ["09:00x"] } }),
    invalid,
  );
  assert.throws(
    () =>
      parseProactiveCheckInState({
        version: 1,
        days: { "2026-11-20": ["09:00", { toString: () => "09:00" }] },
      }),
    invalid,
  );
  assert.throws(
    () =>
      parseProactiveCheckInState({
        version: 1,
        days: { "2026-11-20": ["09:00", "24:00"] },
      }),
    invalid,
  );
});

test("reads and records delivered check-in slots", () => {
  const state = parseProactiveCheckInState({
    version: 1,
    days: { "2026-11-20": ["09:00"] },
  });

  assert.deepEqual(deliveredCheckInSlots(state, "2026-11-20"), ["09:00"]);
  assert.deepEqual(deliveredCheckInSlots(state, "2026-11-21"), []);

  const marked = markProactiveCheckInDelivered(state, "2026-11-20", "21:00");
  assert.deepEqual(marked.days, { "2026-11-20": ["09:00", "21:00"] });
  assert.deepEqual(state.days, { "2026-11-20": ["09:00"] });
  assert.equal(markProactiveCheckInDelivered(state, "2026-11-20", "09:00"), state);
  assert.deepEqual(markProactiveCheckInDelivered(state, "2026-11-21", "09:00").days, {
    "2026-11-20": ["09:00"],
    "2026-11-21": ["09:00"],
  });
});
