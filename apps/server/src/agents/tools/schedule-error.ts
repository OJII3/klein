import {
  MAX_SCHEDULE_INTERVAL_MINUTES,
  ScheduleError,
  type ScheduleErrorCode,
} from "@modules/scheduling/domain/schedule";

const SCHEDULE_ERROR_MESSAGES: Readonly<Record<ScheduleErrorCode, string>> = {
  relative_minutes_too_small: "Specify a relative time of at least 1 minute.",
  relative_minutes_too_large: `Specify a relative time within 1 year (at most ${MAX_SCHEDULE_INTERVAL_MINUTES} minutes).`,
  datetime_in_past: "Specify a date and time in the future.",
  invalid_schedule_type:
    "Invalid schedule type. Use after, at, daily, weekly, or every as allowed by this tool.",
  invalid_stored_schedule: "The stored schedule is invalid.",
  invalid_once_datetime: "A one-time schedule needs a valid date and time.",
  time_required: "A time (HH:mm) is required.",
  weekly_weekdays_required: "A weekly schedule needs at least one weekday.",
  interval_minutes_required: "An interval schedule needs a number of minutes.",
  interval_too_small: "Specify an interval of at least 1 minute.",
  interval_too_large: `Specify an interval within 1 year (at most ${MAX_SCHEDULE_INTERVAL_MINUTES} minutes).`,
  invalid_datetime_format: "Specify the date as YYYY-MM-DD and the time as HH:mm.",
  invalid_datetime: "Specify a valid date and time.",
  invalid_time_format: "Specify the time as HH:mm.",
  invalid_time: "Specify a valid time (hour 00-23, minute 00-59).",
  next_run_uncomputable:
    "Could not compute the next scheduled time. Check the schedule and try again.",
};

export function describeScheduleError(error: unknown): string {
  if (error instanceof ScheduleError) {
    return SCHEDULE_ERROR_MESSAGES[error.code];
  }
  return error instanceof Error ? error.message : String(error);
}

export function toScheduleToolError(error: unknown): Error {
  if (error instanceof ScheduleError) {
    return new Error(describeScheduleError(error), { cause: error });
  }
  return error instanceof Error ? error : new Error(String(error), { cause: error });
}
