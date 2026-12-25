import { randomUUID } from "node:crypto";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import {
  formatJapanDateTime,
  formatSchedule,
  getNextRunAt,
  resolveSchedule,
  type ScheduleInput,
  type StoredSchedule,
} from "@modules/scheduling/domain/schedule";
import { RecurringScheduleSchema } from "@modules/scheduling/domain/schedule-schema";
import type {
  ScheduledTask,
  ScheduledTaskAccessScope,
  WatchTask,
} from "@modules/scheduling/domain/scheduled-task";
import {
  mutateScheduledTask,
  scheduledTaskScope,
} from "@modules/scheduling/ports/scheduled-task-store-operations";
import type { ScheduledTaskStore } from "@modules/scheduling/ports/scheduled-task-store";
import { toScheduleToolError } from "./schedule-error";
import type { WatchCheckRunner } from "@modules/scheduling/ports/watch-check-runner";

const watchPrioritySchema = Type.Union([Type.Literal("normal"), Type.Literal("urgent")]);

interface WatchUpdateDetails {
  readonly id: string;
  readonly updated: boolean;
  readonly enabled: boolean;
  readonly nextRunAt?: string;
}

interface WatchGetDetails {
  readonly id: string;
  readonly found: boolean;
  readonly priority?: "normal" | "urgent";
}

const recurringScheduleSchema = RecurringScheduleSchema;

export function createWatchTools(
  store: ScheduledTaskStore,
  channelId: string,
  accessScope: ScheduledTaskAccessScope,
  watchCheckRunner: WatchCheckRunner,
  ownerWorkerId?: string,
  ownerFeaturesAllowed = false,
) {
  const canManage = (watch: WatchTask) =>
    ownerWorkerId === undefined || watch.ownerWorkerId === ownerWorkerId;
  return [
    defineTool({
      name: "watch_add",
      label: "Add Watch",
      description:
        "Run a JavaScript check on a recurring schedule. The script ends by calling `wake()` to notify the agent or `silent()` to do nothing; ending without either is an error. " +
        "The script runs in a QuickJS sandbox: it reads the array `args`, calls only the watch sandbox tools listed below (for example `tools.fetch_content({ url })`; that `fetch_content` is a read-only subset of the session tool), and prints with `text()` or `console.*`. " +
        "Normal session tools, timers, files, and process APIs are not available inside a watch script. " +
        "`store(key, value)` and `load(key)` keep JSON values between checks of the same watch; storing `undefined` deletes a key. " +
        "Text printed with `text()` or `console.*` becomes the wake output. " +
        "The wake goes to the session that registered the watch: the conversation agent, or the worker that called this tool. " +
        'Set `priority` to "urgent" only for watches whose wake should reach the user immediately; it defaults to "normal". ' +
        "The script runs once before the watch is registered; if that run fails, the watch is not registered. " +
        "Times use Japan Standard Time (JST). Weekly schedules require one or more weekdays: sun, mon, tue, wed, thu, fri, sat. " +
        'When telling the user about a watch, refer to the monitored target or action in plain language rather than saying "watch".',
      parameters: Type.Object({
        name: Type.String({ minLength: 1, maxLength: 100 }),
        schedule: recurringScheduleSchema,
        script: Type.String({ minLength: 1, maxLength: 20_000 }),
        args: Type.Optional(Type.Array(Type.String({ maxLength: 1_000 }), { maxItems: 100 })),
        message: Type.String({ minLength: 1, maxLength: 2_000 }),
        priority: Type.Optional(watchPrioritySchema),
      }),
      exposure: "deferred",
      async execute(_toolCallId, params) {
        const now = Date.now();
        const resolved = resolveScheduleForTool(params.schedule, now);
        const watch: WatchTask = {
          kind: "watch",
          id: randomUUID(),
          channelId,
          accessScope,
          ownerFeaturesAllowed,
          createdAt: new Date(now).toISOString(),
          name: params.name.trim(),
          script: params.script.trim(),
          args: params.args ?? [],
          message: params.message.trim(),
          ...(params.priority !== undefined ? { priority: params.priority } : {}),
          ...(ownerWorkerId ? { ownerWorkerId } : {}),
          enabled: true,
          consecutiveFailures: 0,
          schedule: resolved.schedule,
          nextRunAt: resolved.nextRunAt,
        };
        if (!watch.name || !watch.script || !watch.message) {
          throw new Error("A watch needs a name, a script, and a message.");
        }
        await requireSuccessfulDryRun(
          watchCheckRunner,
          watch,
          "The watch was not registered because its script failed the dry run:",
        );
        await store.create(watch);
        return {
          content: [
            {
              type: "text",
              text:
                `Watch created. ID: ${watch.id} / ${formatSchedule(watch.schedule)}\n` +
                'When replying to the user, describe what you will monitor and when in plain language without using the word "watch".',
            },
          ],
          details: { id: watch.id, nextRunAt: watch.nextRunAt },
        };
      },
    }),
    defineTool({
      name: "watch_update",
      label: "Update Watch",
      description:
        "Update one watch in the current conversation by its ID. Use it to edit the name, schedule, script, args, or notification message, and to disable or re-enable the watch with `enabled`. " +
        'Set `priority` to "urgent" only for watches whose wake should reach the user immediately. Leaving it out keeps the current priority. ' +
        "Changing the schedule or enabling a disabled watch schedules the next check from now. " +
        "Enabling a disabled watch runs the script once first; if that run fails, the watch stays disabled. " +
        "Changing the script or enabling a disabled watch also clears the consecutive failure count and the last error, so the next failure is notified again. " +
        "When updating `script`, follow the watch sandbox contract (`wake()` or `silent()`, `store()`/`load()`, and only the watch sandbox tools listed below). " +
        "Use watch_list to find the ID. " +
        'When telling the user about a watch, refer to the monitored target or action in plain language rather than saying "watch".',
      parameters: Type.Object({
        id: Type.String({ minLength: 1 }),
        name: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
        schedule: Type.Optional(recurringScheduleSchema),
        script: Type.Optional(Type.String({ minLength: 1, maxLength: 20_000 })),
        args: Type.Optional(Type.Array(Type.String({ maxLength: 1_000 }), { maxItems: 100 })),
        message: Type.Optional(Type.String({ minLength: 1, maxLength: 2_000 })),
        enabled: Type.Optional(Type.Boolean()),
        priority: Type.Optional(watchPrioritySchema),
      }),
      exposure: "deferred",
      async execute(_toolCallId, params) {
        const now = Date.now();
        const resolvedSchedule = params.schedule
          ? resolveScheduleForTool(params.schedule, now)
          : undefined;
        const buildUpdated = (base: WatchTask): WatchTask => {
          const enabled = params.enabled ?? base.enabled;
          const script = params.script?.trim() ?? base.script;
          const resetsFailureState = script !== base.script || (enabled && !base.enabled);
          const nextRunAt = resolvedSchedule
            ? resolvedSchedule.nextRunAt
            : enabled && !base.enabled
              ? requireNextRunAt(base.schedule, now)
              : base.nextRunAt;
          return {
            ...(resetsFailureState ? resetWatchFailureState(base) : base),
            name: params.name?.trim() ?? base.name,
            schedule: resolvedSchedule?.schedule ?? base.schedule,
            script,
            args: params.args ?? base.args,
            message: params.message?.trim() ?? base.message,
            ...(params.priority !== undefined ? { priority: params.priority } : {}),
            enabled,
            nextRunAt,
          };
        };
        const findCurrent = async () =>
          (await store.listForScope("watch", channelId, accessScope)).find(
            (watch) => watch.id === params.id && canManage(watch),
          );
        let stored: ScheduledTask | null | undefined;
        let existed = false;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const current = await findCurrent();
          if (!current) {
            existed = false;
            break;
          }
          existed = true;
          const updated = buildUpdated(current);
          if (!updated.name || !updated.script || !updated.message) {
            throw new Error("A watch needs a name, a script, and a message.");
          }
          if (updated.enabled && !current.enabled) {
            await requireSuccessfulDryRun(
              watchCheckRunner,
              updated,
              "The watch was not enabled because its script failed the dry run:",
            );
          }
          // Why: Dry-run the exact record that is saved; retry when a concurrent write changed its inputs.
          const dryRunTarget = watchDryRunKey(updated);
          stored = await mutateScheduledTask(
            store,
            scheduledTaskScope(current),
            params.id,
            (latest) => {
              if (latest.kind !== "watch" || !canManage(latest)) return undefined;
              const next = buildUpdated(latest);
              if (!next.name || !next.script || !next.message) return undefined;
              return watchDryRunKey(next) === dryRunTarget ? next : undefined;
            },
          );
          if (stored) break;
        }
        if (!stored || stored.kind !== "watch") {
          const details: WatchUpdateDetails = { id: params.id, updated: false, enabled: false };
          return {
            content: [
              {
                type: "text",
                text:
                  stored === null || !existed
                    ? `Watch not found in this conversation: ${params.id}`
                    : `Watch ${params.id} changed while it was being updated. Call watch_get to see its current settings, then retry watch_update.`,
              },
            ],
            details,
          };
        }
        const details: WatchUpdateDetails = {
          id: stored.id,
          updated: true,
          enabled: stored.enabled,
          nextRunAt: stored.nextRunAt,
        };
        return {
          content: [
            {
              type: "text",
              text:
                `Watch updated.\n${formatWatch(stored)}\n` +
                'When replying to the user, refer to the monitored target or change in plain language without using the word "watch".',
            },
          ],
          details,
        };
      },
    }),
    defineTool({
      name: "watch_list",
      label: "List Watches",
      description:
        "List watches attached to the current conversation, or the watches owned by this worker session, including their next run and last status. " +
        'When mentioning them to the user, refer to the monitored targets or checks in plain language rather than saying "watch".',
      parameters: Type.Object({}),
      exposure: "deferred",
      async execute() {
        const watches = (await store.listForScope("watch", channelId, accessScope)).filter(
          (watch) => canManage(watch),
        );
        return {
          content: [
            {
              type: "text",
              text:
                watches.length === 0
                  ? "No watches in this conversation."
                  : watches.map((watch) => formatWatch(watch)).join("\n"),
            },
          ],
          details: {
            watches: watches.map((watch) => serializeWatchListItem(watch)),
          },
        };
      },
    }),
    defineTool({
      name: "watch_get",
      label: "Show Watch",
      description:
        "Show one watch in the current conversation by its ID, including its script, args, schedule, saved state, and notification message. Use watch_list to find the ID. " +
        'When mentioning it to the user, refer to the monitored target or check in plain language rather than saying "watch".',
      parameters: Type.Object({ id: Type.String({ minLength: 1 }) }),
      exposure: "deferred",
      async execute(_toolCallId, params) {
        const watches = await store.listForScope("watch", channelId, accessScope);
        const watch = watches.find(
          (candidate) => candidate.id === params.id && canManage(candidate),
        );
        if (!watch) {
          const details: WatchGetDetails = { id: params.id, found: false };
          return {
            content: [
              {
                type: "text",
                text: `Watch not found in this conversation: ${params.id}`,
              },
            ],
            details,
          };
        }
        const details: WatchGetDetails = {
          id: watch.id,
          found: true,
          priority: watch.priority ?? "normal",
        };
        return {
          content: [{ type: "text", text: formatWatchDetails(watch) }],
          details,
        };
      },
    }),
    defineTool({
      name: "watch_delete",
      label: "Delete Watch",
      description:
        "Delete one watch in the current conversation by its ID. Use watch_list to find the ID. " +
        'When confirming to the user, refer to the monitored target or check in plain language rather than saying "watch".',
      parameters: Type.Object({ id: Type.String({ minLength: 1 }) }),
      exposure: "deferred",
      async execute(_toolCallId, params) {
        const watches = await store.listForScope("watch", channelId, accessScope);
        const watch = watches.find(
          (candidate) => candidate.id === params.id && canManage(candidate),
        );
        const deleted = watch
          ? await store.delete("watch", channelId, accessScope, params.id)
          : false;
        return {
          content: [
            {
              type: "text",
              text: deleted
                ? `Deleted watch ${params.id}.`
                : `Watch not found in this conversation: ${params.id}`,
            },
          ],
          details: { id: params.id, deleted },
        };
      },
    }),
  ] as const;
}

interface WatchListItem {
  readonly id: string;
  readonly name: string;
  readonly nextRunAt: string;
  readonly schedule: string;
  readonly script: string;
  readonly args: readonly string[];
  readonly message: string;
  readonly priority: "normal" | "urgent";
  readonly enabled: boolean;
  readonly consecutiveFailures: number;
  ownerWorkerId?: string;
  lastCheckedAt?: string;
  lastTriggeredAt?: string;
  lastStatus?: WatchTask["lastStatus"];
  lastError?: string;
}

function serializeWatchListItem(watch: WatchTask): WatchListItem {
  const item: WatchListItem = {
    id: watch.id,
    name: watch.name,
    nextRunAt: watch.nextRunAt,
    schedule: formatSchedule(watch.schedule),
    script: watch.script,
    args: watch.args,
    message: watch.message,
    priority: watch.priority ?? "normal",
    enabled: watch.enabled,
    consecutiveFailures: watch.consecutiveFailures,
  };
  if (watch.ownerWorkerId) item.ownerWorkerId = watch.ownerWorkerId;
  if (watch.lastCheckedAt) item.lastCheckedAt = watch.lastCheckedAt;
  if (watch.lastTriggeredAt) item.lastTriggeredAt = watch.lastTriggeredAt;
  if (watch.lastStatus) item.lastStatus = watch.lastStatus;
  if (watch.lastError) item.lastError = watch.lastError;
  return item;
}

function formatWatch(watch: WatchTask): string {
  const status = watch.lastStatus ? ` / last status: ${watch.lastStatus}` : "";
  const error = watch.lastError ? ` / error: ${watch.lastError}` : "";
  const owner = watch.ownerWorkerId ? ` / worker: ${watch.ownerWorkerId}` : "";
  const lastTriggeredAt = watch.lastTriggeredAt
    ? ` / last triggered: ${formatJapanDateTime(watch.lastTriggeredAt)}`
    : "";
  const nextRun = watch.enabled ? `next: ${formatJapanDateTime(watch.nextRunAt)}` : "paused";
  return `- ${watch.id}: ${watch.name} — ${formatSchedule(watch.schedule)} / ${nextRun}${owner}${status}${lastTriggeredAt}${error}`;
}

function formatWatchDetails(watch: WatchTask): string {
  const nextRun = watch.enabled ? `next: ${formatJapanDateTime(watch.nextRunAt)}` : "next: paused";
  const args = watch.args.length === 0 ? "none" : JSON.stringify(watch.args);
  const state = watch.state === undefined ? "none" : JSON.stringify(watch.state);
  return [
    `${watch.id}: ${watch.name}`,
    `schedule: ${formatSchedule(watch.schedule)}`,
    nextRun,
    ...(watch.ownerWorkerId ? [`owner worker: ${watch.ownerWorkerId}`] : []),
    `args: ${args}`,
    `message: ${watch.message}`,
    `state: ${state}`,
    "script:",
    "```js",
    watch.script,
    "```",
  ].join("\n");
}

function resolveScheduleForTool(schedule: ScheduleInput, now: number) {
  try {
    return resolveSchedule(schedule, now);
  } catch (error) {
    throw toScheduleToolError(error);
  }
}

function requireNextRunAt(schedule: StoredSchedule, now: number): string {
  let nextRunAt: string | undefined;
  try {
    nextRunAt = getNextRunAt(schedule, now);
  } catch (error) {
    throw toScheduleToolError(error);
  }
  if (!nextRunAt) throw new Error("Could not compute the next run time for the watch.");
  return nextRunAt;
}

function resetWatchFailureState(watch: WatchTask): WatchTask {
  const { lastStatus: _lastStatus, lastError: _lastError, ...rest } = watch;
  return { ...rest, consecutiveFailures: 0 };
}

function watchDryRunKey(watch: WatchTask): string {
  return JSON.stringify([
    watch.script,
    watch.args,
    watch.state ?? null,
    watch.ownerFeaturesAllowed === true,
  ]);
}

async function requireSuccessfulDryRun(
  runner: WatchCheckRunner,
  watch: WatchTask,
  failureMessage: string,
): Promise<void> {
  try {
    await runner.run(watch);
  } catch (error) {
    throw new Error(`${failureMessage}${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
}
