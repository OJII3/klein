import assert from "node:assert/strict";

import { test } from "bun:test";

import { isWithinQuietHours } from "./quiet-hours";

const MINUTE = 60_000;
const JST_OFFSET = 9 * 60 * MINUTE;

function japanTime(year: number, month: number, day: number, hour: number, minute = 0): number {
  return Date.UTC(year, month - 1, day, hour, minute) - JST_OFFSET;
}

test("handles quiet hours inside one day at both boundaries", () => {
  const quietHours = { start: "09:00", end: "17:00" };
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 20, 8, 59)), false);
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 20, 9, 0)), true);
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 20, 12, 0)), true);
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 20, 16, 59)), true);
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 20, 17, 0)), false);
});

test("handles quiet hours within the same hour", () => {
  const quietHours = { start: "09:10", end: "09:20" };
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 20, 9, 9)), false);
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 20, 9, 10)), true);
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 20, 9, 15)), true);
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 20, 9, 20)), false);
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 20, 9, 21)), false);
});

test("handles quiet hours that cross midnight", () => {
  const quietHours = { start: "23:00", end: "08:00" };
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 20, 22, 59)), false);
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 20, 23, 0)), true);
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 21, 0, 0)), true);
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 21, 7, 59)), true);
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 21, 8, 0)), false);
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 21, 12, 0)), false);
});

test("treats equal quiet hour bounds as empty instead of all day", () => {
  const quietHours = { start: "23:00", end: "23:00" };
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 20, 23, 0)), false);
  assert.equal(isWithinQuietHours(quietHours, japanTime(2026, 11, 20, 12, 0)), false);
});
