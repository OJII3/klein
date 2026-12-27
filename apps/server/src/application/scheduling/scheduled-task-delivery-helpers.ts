import { getNextRunAt, type StoredSchedule, type ScheduledTask } from "@modules/scheduling";

export function requireNextRunAt(schedule: StoredSchedule, now: number): string {
  const nextRunAt = getNextRunAt(schedule, now);
  if (!nextRunAt) throw new Error("Could not compute the next run time for the schedule.");
  return nextRunAt;
}

export function taskKey(task: ScheduledTask): string {
  return `${task.id}:${task.nextRunAt}`;
}

/** Why: Saved fields reject an empty error message, and a thrown error may carry no message. */
export function failureReason(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > 0 ? message : fallback;
}
