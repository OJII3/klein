import { isRecord } from "@shared/kernel/type-guards";

export interface ProactiveCheckInState {
  readonly version: 1;
  readonly days: Readonly<Record<string, readonly string[]>>;
}

export const EMPTY_PROACTIVE_CHECK_IN_STATE: ProactiveCheckInState = {
  version: 1,
  days: {},
};

export function parseProactiveCheckInState(value: unknown): ProactiveCheckInState {
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.days)) {
    throw new Error("Check-in state is invalid.");
  }

  const days: Record<string, readonly string[]> = {};
  for (const [date, slots] of Object.entries(value.days)) {
    if (!isDateKey(date) || !Array.isArray(slots)) {
      throw new Error("Check-in state is invalid.");
    }
    if (!slots.every((slot) => typeof slot === "string" && isTime(slot))) {
      throw new Error("Check-in state is invalid.");
    }
    days[date] = [...new Set(slots)];
  }

  return { version: 1, days };
}

export function deliveredCheckInSlots(
  state: ProactiveCheckInState,
  date: string,
): readonly string[] {
  return state.days[date] ?? [];
}

export function markProactiveCheckInDelivered(
  state: ProactiveCheckInState,
  date: string,
  slot: string,
): ProactiveCheckInState {
  const slots = deliveredCheckInSlots(state, date);
  if (slots.includes(slot)) return state;

  return {
    version: 1,
    days: {
      ...state.days,
      [date]: [...slots, slot],
    },
  };
}

function isDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

function isTime(value: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(value);
}
