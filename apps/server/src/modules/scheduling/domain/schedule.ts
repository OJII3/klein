import {
  formatJapanDateTime,
  JAPAN_TIME_ZONE_OFFSET_MS,
  japanDateKey,
  japanLocalParts,
  japanTimestampForDateTime,
  JapanTimeError,
  parseJapanTime,
} from "@shared/kernel/japan-time";
import { isRecord } from "@shared/kernel/type-guards";

import {
  MAX_SCHEDULE_INTERVAL_MINUTES,
  SCHEDULE_WEEKDAYS,
  type RecurringSchedule,
  type ScheduleInput,
  type ScheduleWeekday,
  type StoredSchedule,
} from "./schedule-schema";

export {
  MAX_SCHEDULE_INTERVAL_MINUTES,
  RecurringScheduleSchema,
  ScheduleSchema,
  SCHEDULE_WEEKDAYS,
  StoredScheduleSchema,
} from "./schedule-schema";
export type {
  RecurringSchedule,
  ScheduleInput,
  ScheduleWeekday,
  StoredSchedule,
} from "./schedule-schema";
export { formatJapanDateTime };

export interface ResolvedSchedule {
  readonly schedule: StoredSchedule;
  readonly nextRunAt: string;
}

export type ScheduleErrorCode =
  | "relative_minutes_too_small"
  | "relative_minutes_too_large"
  | "datetime_in_past"
  | "invalid_schedule_type"
  | "invalid_stored_schedule"
  | "invalid_once_datetime"
  | "time_required"
  | "weekly_weekdays_required"
  | "interval_minutes_required"
  | "interval_too_small"
  | "interval_too_large"
  | "invalid_datetime_format"
  | "invalid_datetime"
  | "invalid_time_format"
  | "invalid_time"
  | "next_run_uncomputable";

// Format: domain errors carry only a machine-readable code; callers render English messages.
export class ScheduleError extends Error {
  constructor(
    readonly code: ScheduleErrorCode,
    readonly detail?: string,
  ) {
    super(code);
    this.name = "ScheduleError";
  }
}

export function resolveSchedule(input: ScheduleInput, now: number): ResolvedSchedule {
  switch (input.type) {
    case "after": {
      if (!Number.isInteger(input.minutes) || input.minutes < 1) {
        throw new ScheduleError("relative_minutes_too_small");
      }
      if (input.minutes > MAX_SCHEDULE_INTERVAL_MINUTES) {
        throw new ScheduleError("relative_minutes_too_large");
      }
      const at = new Date(now + input.minutes * 60_000).toISOString();
      return { schedule: { type: "once", at }, nextRunAt: at };
    }
    case "at": {
      const date = input.date ?? japanDateKey(now);
      let timestamp = parseJapanDateTime(date, input.time);
      if (!input.date && timestamp <= now) timestamp += 24 * 60 * 60 * 1_000;
      if (input.date && timestamp <= now) throw new ScheduleError("datetime_in_past");
      const at = new Date(timestamp).toISOString();
      return { schedule: { type: "once", at }, nextRunAt: at };
    }
    case "daily":
    case "weekly":
    case "every": {
      const nextRunAt = getFirstRunAt(input, now);
      return { schedule: input, nextRunAt };
    }
    default: {
      const exhaustive: never = input;
      throw new ScheduleError("invalid_schedule_type", String(exhaustive));
    }
  }
}

export function getNextRunAt(schedule: StoredSchedule, now: number): string | undefined {
  if (schedule.type === "once") return undefined;
  return new Date(getNextRecurringTimestamp(schedule, now)).toISOString();
}

export function isRecurringSchedule(schedule: StoredSchedule): schedule is RecurringSchedule {
  return schedule.type !== "once";
}

export function formatSchedule(schedule: StoredSchedule): string {
  switch (schedule.type) {
    case "once":
      return `${formatJapanDateTime(schedule.at)} JST`;
    case "daily":
      return `daily ${schedule.time} JST`;
    case "weekly":
      return `weekly ${schedule.weekdays.join(",")} ${schedule.time} JST`;
    case "every":
      return schedule.minutes === 1 ? "every 1 minute" : `every ${schedule.minutes} minutes`;
    default: {
      const exhaustive: never = schedule;
      throw new ScheduleError("invalid_schedule_type", String(exhaustive));
    }
  }
}

export function parseStoredSchedule(value: unknown): StoredSchedule {
  if (!isRecord(value)) {
    throw new ScheduleError("invalid_stored_schedule");
  }
  switch (value.type) {
    case "once":
      if (typeof value.at !== "string" || !Number.isFinite(Date.parse(value.at))) {
        throw new ScheduleError("invalid_once_datetime");
      }
      return { type: "once", at: value.at };
    case "daily":
      if (typeof value.time !== "string") {
        throw new ScheduleError("time_required");
      }
      parseTime(value.time);
      return { type: "daily", time: value.time };
    case "weekly": {
      if (typeof value.time !== "string") {
        throw new ScheduleError("time_required");
      }
      parseTime(value.time);
      if (!isScheduleWeekdays(value.weekdays)) {
        throw new ScheduleError("weekly_weekdays_required");
      }
      return {
        type: "weekly",
        time: value.time,
        weekdays: value.weekdays,
      };
    }
    case "every":
      if (typeof value.minutes !== "number") {
        throw new ScheduleError("interval_minutes_required");
      }
      if (!Number.isInteger(value.minutes) || value.minutes < 1) {
        throw new ScheduleError("interval_too_small");
      }
      if (value.minutes > MAX_SCHEDULE_INTERVAL_MINUTES) {
        throw new ScheduleError("interval_too_large");
      }
      return { type: "every", minutes: value.minutes };
    default:
      throw new ScheduleError("invalid_schedule_type");
  }
}

function getFirstRunAt(schedule: RecurringSchedule, now: number): string {
  return new Date(getNextRecurringTimestamp(schedule, now)).toISOString();
}

function getNextRecurringTimestamp(schedule: RecurringSchedule, now: number): number {
  switch (schedule.type) {
    case "daily":
      return getNextDailyTimestamp(schedule.time, now);
    case "weekly":
      return getNextWeeklyTimestamp(schedule.time, schedule.weekdays, now);
    case "every":
      if (!Number.isInteger(schedule.minutes) || schedule.minutes < 1) {
        throw new ScheduleError("interval_too_small");
      }
      if (schedule.minutes > MAX_SCHEDULE_INTERVAL_MINUTES) {
        throw new ScheduleError("interval_too_large");
      }
      return now + schedule.minutes * 60_000;
    default: {
      const exhaustive: never = schedule;
      throw new ScheduleError("invalid_schedule_type", String(exhaustive));
    }
  }
}

function isScheduleWeekdays(value: unknown): value is ScheduleWeekday[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((weekday): weekday is ScheduleWeekday => isScheduleWeekday(weekday))
  );
}

function isScheduleWeekday(value: unknown): value is ScheduleWeekday {
  return typeof value === "string" && SCHEDULE_WEEKDAYS.some((weekday) => weekday === value);
}

function parseJapanDateTime(date: string, time: string): number {
  try {
    return japanTimestampForDateTime(date, time);
  } catch (error) {
    throw toScheduleError(error);
  }
}

function parseTime(time: string): { readonly hour: number; readonly minute: number } {
  try {
    return parseJapanTime(time);
  } catch (error) {
    throw toScheduleError(error);
  }
}

function toScheduleError(error: unknown): ScheduleError {
  if (error instanceof JapanTimeError) return new ScheduleError(error.code);
  return error instanceof Error
    ? new ScheduleError("invalid_datetime", error.message)
    : new ScheduleError("invalid_datetime");
}

function getNextDailyTimestamp(time: string, now: number): number {
  const { hour, minute } = parseTime(time);
  const localNow = japanLocalParts(now);
  let timestamp = Date.UTC(localNow.year, localNow.month - 1, localNow.day, hour, minute);
  const wallNow = Date.UTC(
    localNow.year,
    localNow.month - 1,
    localNow.day,
    localNow.hour,
    localNow.minute,
    localNow.second,
    localNow.millisecond,
  );
  if (timestamp <= wallNow) timestamp += 24 * 60 * 60 * 1_000;
  return timestamp - JAPAN_TIME_ZONE_OFFSET_MS;
}

function getNextWeeklyTimestamp(
  time: string,
  weekdays: readonly ScheduleWeekday[],
  now: number,
): number {
  if (weekdays.length === 0) throw new ScheduleError("weekly_weekdays_required");
  const { hour, minute } = parseTime(time);
  const localNow = japanLocalParts(now);
  const today = Date.UTC(localNow.year, localNow.month - 1, localNow.day);
  const wallNow = Date.UTC(
    localNow.year,
    localNow.month - 1,
    localNow.day,
    localNow.hour,
    localNow.minute,
    localNow.second,
    localNow.millisecond,
  );
  const weekdayNumbers = new Set(weekdays.map((weekday) => SCHEDULE_WEEKDAYS.indexOf(weekday)));

  for (let daysAhead = 0; daysAhead <= 7; daysAhead += 1) {
    const date = today + daysAhead * 24 * 60 * 60 * 1_000;
    const timestamp = date + (hour * 60 + minute) * 60_000;
    if (timestamp > wallNow && weekdayNumbers.has(new Date(date).getUTCDay())) {
      return timestamp - JAPAN_TIME_ZONE_OFFSET_MS;
    }
  }

  throw new ScheduleError("next_run_uncomputable");
}
