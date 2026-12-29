import assert from "node:assert/strict";

import { test } from "bun:test";

import { dueCheckInSlots, type DueCheckInSlotsInput } from "./proactive-check-in-schedule";
import type { ProactiveCheckInState } from "./proactive-check-in-state";

const MINUTE = 60_000;
const JST_OFFSET = 9 * 60 * MINUTE;
const quietHours = { start: "23:00", end: "08:00" };

function japanTime(year: number, month: number, day: number, hour: number, minute = 0): number {
  return Date.UTC(year, month - 1, day, hour, minute) - JST_OFFSET;
}

function stateWith(days: Readonly<Record<string, readonly string[]>>): ProactiveCheckInState {
  return { version: 1, days };
}

function due(overrides: Partial<DueCheckInSlotsInput>): readonly string[] {
  return dueCheckInSlots({
    times: ["09:00", "10:00", "11:00"],
    quietHours,
    maxPerDay: 3,
    state: stateWith({}),
    now: japanTime(2026, 11, 20, 13, 0),
    ...overrides,
  });
}

test("returns sorted, deduplicated due slots that are not delivered", () => {
  assert.deepEqual(
    due({
      times: ["12:00", "09:00", "09:00", "10:30"],
      now: japanTime(2026, 11, 20, 10, 0),
    }),
    ["09:00"],
  );
  assert.deepEqual(
    due({
      times: ["09:00", "10:00", "11:00"],
      state: stateWith({ "2026-11-20": ["09:00"] }),
    }),
    ["10:00", "11:00"],
  );
  assert.deepEqual(
    due({
      times: ["09:00", "10:00", "11:00"],
      state: stateWith({ "2026-11-19": ["09:00", "10:00", "11:00"] }),
    }),
    ["09:00", "10:00", "11:00"],
  );
});

test("limits due slots to the remaining daily allowance", () => {
  assert.deepEqual(
    due({
      times: ["09:00", "10:00", "11:00"],
      state: stateWith({ "2026-11-20": ["09:00"] }),
      maxPerDay: 2,
    }),
    ["10:00"],
  );
  assert.deepEqual(
    due({
      times: ["09:00", "10:00", "11:00"],
      state: stateWith({ "2026-11-20": ["09:00", "10:00"] }),
      maxPerDay: 2,
    }),
    [],
  );
  assert.deepEqual(due({ times: ["09:00"], maxPerDay: 0 }), []);
});

test("returns no slots during quiet hours", () => {
  assert.deepEqual(due({ now: japanTime(2026, 11, 20, 23, 30) }), []);
  assert.deepEqual(due({ times: ["07:00"], now: japanTime(2026, 11, 21, 7, 59) }), []);
  assert.deepEqual(due({ times: ["07:00"], now: japanTime(2026, 11, 21, 8, 0) }), ["07:00"]);
});
