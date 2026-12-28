import { getJapanMinuteOfDay, parseJapanTime } from "@shared/kernel/japan-time";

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

function toMinuteOfDay(time: { hour: number; minute: number }): number {
  return time.hour * 60 + time.minute;
}
