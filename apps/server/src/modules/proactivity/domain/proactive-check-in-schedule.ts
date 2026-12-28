import { japanDateKey, japanTimestampForToday } from "@shared/kernel/japan-time";

import { deliveredCheckInSlots, type ProactiveCheckInState } from "./proactive-check-in-state";
import { isWithinQuietHours } from "./quiet-hours";

export interface DueCheckInSlotsInput {
  readonly times: readonly string[];
  readonly quietHours: { readonly start: string; readonly end: string };
  readonly maxPerDay: number;
  readonly state: ProactiveCheckInState;
  readonly now: number;
}

export function dueCheckInSlots(input: DueCheckInSlotsInput): readonly string[] {
  const { times, quietHours, maxPerDay, state, now } = input;
  if (isWithinQuietHours(quietHours, now)) return [];

  const delivered = new Set(deliveredCheckInSlots(state, japanDateKey(now)));
  const remaining = Math.max(0, maxPerDay - delivered.size);
  if (remaining === 0) return [];

  return [...new Set(times)]
    .toSorted((left, right) => left.localeCompare(right))
    .filter((slot) => !delivered.has(slot) && now >= japanTimestampForToday(slot, now))
    .slice(0, remaining);
}
