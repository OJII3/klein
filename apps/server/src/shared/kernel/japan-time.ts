export const JAPAN_TIME_ZONE = "Asia/Tokyo";
export const JAPAN_TIME_ZONE_OFFSET_MS = 9 * 60 * 60 * 1_000;

const MINUTES_PER_DAY = 24 * 60;

export type JapanTimeErrorCode =
  "invalid_time_format" | "invalid_time" | "invalid_datetime_format" | "invalid_datetime";

// Format: errors carry only a machine-readable code; callers render messages.
export class JapanTimeError extends Error {
  constructor(readonly code: JapanTimeErrorCode) {
    super(code);
    this.name = "JapanTimeError";
  }
}

export interface JapanLocalParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly millisecond: number;
  readonly weekday: number;
}

export function japanLocalParts(timestamp: number): JapanLocalParts {
  const local = new Date(timestamp + JAPAN_TIME_ZONE_OFFSET_MS);
  return {
    year: local.getUTCFullYear(),
    month: local.getUTCMonth() + 1,
    day: local.getUTCDate(),
    hour: local.getUTCHours(),
    minute: local.getUTCMinutes(),
    second: local.getUTCSeconds(),
    millisecond: local.getUTCMilliseconds(),
    weekday: local.getUTCDay(),
  };
}

export function parseJapanTime(value: string): { hour: number; minute: number } {
  const match = /^(\d{2}):(\d{2})$/u.exec(value);
  if (!match) throw new JapanTimeError("invalid_time_format");
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) throw new JapanTimeError("invalid_time");
  return { hour, minute };
}

export function japanTimestampForDateTime(date: string, time: string): number {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date);
  const timeMatch = /^(\d{2}):(\d{2})$/u.exec(time);
  if (!dateMatch || !timeMatch) throw new JapanTimeError("invalid_datetime_format");

  const [, year, month, day] = dateMatch;
  const [, hour, minute] = timeMatch;
  const timestamp = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
  );
  const parsed = new Date(timestamp);
  if (
    parsed.getUTCFullYear() !== Number(year) ||
    parsed.getUTCMonth() + 1 !== Number(month) ||
    parsed.getUTCDate() !== Number(day) ||
    Number(hour) > 23 ||
    Number(minute) > 59
  ) {
    throw new JapanTimeError("invalid_datetime");
  }
  return timestamp - JAPAN_TIME_ZONE_OFFSET_MS;
}

export function isWithinQuietHours(
  quietHours: { start: string; end: string },
  now: number,
): boolean {
  const start = toMinuteOfDay(parseJapanTime(quietHours.start));
  const end = toMinuteOfDay(parseJapanTime(quietHours.end));
  if (start === end) return false;

  const current = getJapanMinuteOfDay(now);
  if (start < end) return current >= start && current < end;
  return current >= start || current < end;
}

export function japanDateKey(now: number): string {
  const parts = japanLocalParts(now);
  return [
    parts.year.toString().padStart(4, "0"),
    parts.month.toString().padStart(2, "0"),
    parts.day.toString().padStart(2, "0"),
  ].join("-");
}

export function isAtOrAfterJapanTime(time: string, now: number): boolean {
  return getJapanMinuteOfDay(now) >= toMinuteOfDay(parseJapanTime(time));
}

export function japanTimestampForToday(time: string, now: number): number {
  parseJapanTime(time);
  return Date.parse(`${japanDateKey(now)}T${time}:00+09:00`);
}

export function getJapanMinuteOfDay(now: number): number {
  const local = japanLocalParts(now);
  return local.hour * 60 + local.minute;
}

export function formatJapanDateTime(timestamp: string | number): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: JAPAN_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(timestamp));
  const part = (type: string): string =>
    parts.find((candidate) => candidate.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")} (${part("weekday")}) ${part("hour")}:${part("minute")}`;
}

export function formatJapanLongTimestamp(timestamp: string | number): string {
  return formatJapanTimestamp(timestamp, "ja-JP", {
    dateStyle: "full",
    timeStyle: "long",
  });
}

export function formatJapanTimestamp(
  timestamp: string | number,
  locale: Intl.LocalesArgument,
  options: Intl.DateTimeFormatOptions,
): string {
  return new Intl.DateTimeFormat(locale, {
    ...options,
    timeZone: JAPAN_TIME_ZONE,
  }).format(new Date(timestamp));
}

function toMinuteOfDay(time: { hour: number; minute: number }): number {
  return (time.hour * 60 + time.minute) % MINUTES_PER_DAY;
}
