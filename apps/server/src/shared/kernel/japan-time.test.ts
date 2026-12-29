import assert from "node:assert/strict";

import { test } from "bun:test";

import {
  JapanTimeError,
  formatJapanDateTime,
  formatJapanLongTimestamp,
  formatJapanTimestamp,
  isAtOrAfterJapanTime,
  japanDateKey,
  japanTimestampForDateTime,
  japanTimestampForToday,
  parseJapanTime,
} from "./japan-time";

test("parses Japan date-times and rejects invalid values", () => {
  assert.equal(japanTimestampForDateTime("2026-11-20", "09:05"), japanTime(2026, 11, 20, 9, 5));
  assert.equal(japanTimestampForDateTime("2026-11-20", "23:59"), japanTime(2026, 11, 20, 23, 59));
  assert.throws(() => japanTimestampForDateTime("2026-11-20", "9:05"), /invalid_datetime_format/u);
  assert.throws(
    () => japanTimestampForDateTime("2026-11-20x", "09:05"),
    /invalid_datetime_format/u,
  );
  assert.throws(
    () => japanTimestampForDateTime("x2026-11-20", "09:05"),
    /invalid_datetime_format/u,
  );
  assert.throws(
    () => japanTimestampForDateTime("2026-11-20", "09:05x"),
    /invalid_datetime_format/u,
  );
  assert.throws(
    () => japanTimestampForDateTime("2026-11-20", "x09:05"),
    /invalid_datetime_format/u,
  );
  assert.throws(() => japanTimestampForDateTime("2026-02-30", "09:05"), /invalid_datetime/u);
  assert.throws(() => japanTimestampForDateTime("2026-13-01", "09:05"), /invalid_datetime/u);
  assert.throws(() => japanTimestampForDateTime("2026-00-01", "09:05"), /invalid_datetime/u);
  assert.throws(() => japanTimestampForDateTime("0099-01-01", "09:05"), /invalid_datetime/u);
  assert.throws(() => japanTimestampForDateTime("2026-11-20", "24:00"), /invalid_datetime/u);
  assert.throws(() => japanTimestampForDateTime("2026-11-20", "09:60"), /invalid_datetime/u);
});

const MINUTE = 60_000;
const JST_OFFSET = 9 * 60 * MINUTE;

function japanTime(year: number, month: number, day: number, hour: number, minute = 0): number {
  return Date.UTC(year, month - 1, day, hour, minute) - JST_OFFSET;
}

test("parses Japan times and rejects invalid values", () => {
  assert.deepEqual(parseJapanTime("09:05"), { hour: 9, minute: 5 });
  assert.deepEqual(parseJapanTime("00:00"), { hour: 0, minute: 0 });
  assert.deepEqual(parseJapanTime("23:59"), { hour: 23, minute: 59 });
  assert.throws(() => parseJapanTime("9:05"), /invalid_time_format/u);
  assert.throws(() => parseJapanTime("09:05x"), /invalid_time_format/u);
  assert.throws(() => parseJapanTime("x09:05"), /invalid_time_format/u);
  assert.throws(() => parseJapanTime("24:00"), /invalid_time/u);
  assert.throws(() => parseJapanTime("09:60"), /invalid_time/u);
});

test("reports Japan time error names and codes", () => {
  const error = new JapanTimeError("invalid_time");
  assert.equal(error.name, "JapanTimeError");
  assert.equal(error.code, "invalid_time");
  assert.equal(error.message, "invalid_time");
});

test("derives the Japan date key around the UTC day boundary", () => {
  assert.equal(japanDateKey(Date.parse("2026-11-19T14:59:59.999Z")), "2026-11-19");
  assert.equal(japanDateKey(Date.parse("2026-11-19T15:00:00.000Z")), "2026-11-20");
  assert.equal(japanDateKey(Date.parse("2026-11-20T14:59:59.999Z")), "2026-11-20");
  assert.equal(japanDateKey(japanTime(2026, 1, 1, 0, 0)), "2026-01-01");
  assert.equal(japanDateKey(japanTime(999, 1, 1, 0, 0)), "0999-01-01");
});

test("returns today's Japan time as an epoch timestamp", () => {
  assert.equal(
    japanTimestampForToday("09:00", japanTime(2026, 11, 20, 8, 59)),
    japanTime(2026, 11, 20, 9, 0),
  );
  assert.equal(
    japanTimestampForToday("09:00", japanTime(2026, 11, 20, 23, 30)),
    japanTime(2026, 11, 20, 9, 0),
  );
  assert.equal(
    japanTimestampForToday("00:00", Date.parse("2026-11-19T14:59:59.999Z")),
    japanTime(2026, 11, 19, 0, 0),
  );
  assert.equal(
    japanTimestampForToday("00:00", Date.parse("2026-11-19T15:00:00.000Z")),
    japanTime(2026, 11, 20, 0, 0),
  );
  assert.throws(
    () => japanTimestampForToday("24:00", japanTime(2026, 11, 20, 8, 0)),
    /invalid_time/u,
  );
  assert.throws(
    () => japanTimestampForToday("9:00", japanTime(2026, 11, 20, 8, 0)),
    /invalid_time_format/u,
  );
});

test("checks whether the Japan day has reached a time", () => {
  assert.equal(isAtOrAfterJapanTime("09:00", japanTime(2026, 11, 20, 8, 59)), false);
  assert.equal(isAtOrAfterJapanTime("09:00", japanTime(2026, 11, 20, 9, 0)), true);
  assert.equal(isAtOrAfterJapanTime("09:00", japanTime(2026, 11, 20, 9, 1)), true);
  assert.equal(isAtOrAfterJapanTime("00:00", japanTime(2026, 11, 20, 0, 0)), true);
  assert.equal(isAtOrAfterJapanTime("23:59", japanTime(2026, 11, 20, 23, 58)), false);
});

test("formats Japan date-times", () => {
  const timestamp = Date.parse("2026-11-19T15:05:00.000Z");
  assert.equal(formatJapanDateTime(timestamp), "2026-11-20 (Fri) 00:05");
  assert.equal(
    formatJapanTimestamp(timestamp, "en-GB", { dateStyle: "short", timeStyle: "short" }),
    "20/11/2026, 00:05",
  );
  assert.match(formatJapanLongTimestamp(timestamp), /^2026年11月20日金曜日 0:05:00/u);
});
