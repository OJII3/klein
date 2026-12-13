import { Type, type Static } from "typebox";

export const SCHEDULE_WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/** Why: One year. Keeps every interval well inside the range of a JavaScript Date. */
export const MAX_SCHEDULE_INTERVAL_MINUTES = 525_600;

export type ScheduleWeekday = (typeof SCHEDULE_WEEKDAYS)[number];

const weekdaySchema = Type.Union([
  Type.Literal("sun"),
  Type.Literal("mon"),
  Type.Literal("tue"),
  Type.Literal("wed"),
  Type.Literal("thu"),
  Type.Literal("fri"),
  Type.Literal("sat"),
]);

const timeSchema = Type.String({ pattern: "^\\d{2}:\\d{2}$" });
const minutesSchema = Type.Integer({ minimum: 1, maximum: MAX_SCHEDULE_INTERVAL_MINUTES });

const afterScheduleSchema = Type.Object({
  type: Type.Literal("after"),
  minutes: minutesSchema,
});

const atScheduleSchema = Type.Object({
  type: Type.Literal("at"),
  date: Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" })),
  time: timeSchema,
});

const dailyScheduleSchema = Type.Object({
  type: Type.Literal("daily"),
  time: timeSchema,
});

const weeklyScheduleSchema = Type.Object({
  type: Type.Literal("weekly"),
  time: timeSchema,
  weekdays: Type.Array(weekdaySchema, { minItems: 1, uniqueItems: true }),
});

const everyScheduleSchema = Type.Object({
  type: Type.Literal("every"),
  minutes: minutesSchema,
});

const onceStoredScheduleSchema = Type.Object({
  type: Type.Literal("once"),
  at: Type.String({ minLength: 1 }),
});

export const RecurringScheduleSchema = Type.Union([
  dailyScheduleSchema,
  weeklyScheduleSchema,
  everyScheduleSchema,
]);

export const ScheduleSchema = Type.Union(
  [
    afterScheduleSchema,
    atScheduleSchema,
    dailyScheduleSchema,
    weeklyScheduleSchema,
    everyScheduleSchema,
  ],
  {
    description:
      "Once ('after'/'at') or recurring ('every' N minutes, 'daily', 'weekly'). With 'at', omit date for the next occurrence.",
  },
);

export const StoredScheduleSchema = Type.Union([
  onceStoredScheduleSchema,
  dailyScheduleSchema,
  weeklyScheduleSchema,
  everyScheduleSchema,
]);

export type RecurringSchedule = Static<typeof RecurringScheduleSchema>;

export type StoredSchedule = Static<typeof StoredScheduleSchema>;

export type ScheduleInput = Static<typeof ScheduleSchema>;
