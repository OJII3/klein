import type { ScheduledTask, ScheduledTaskAccessScope } from "../domain/scheduled-task";
import type { ScheduledTaskMutation, ScheduledTaskStore } from "./scheduled-task-store";

export interface ScheduledTaskScope {
  readonly kind: ScheduledTask["kind"];
  readonly channelId: string;
  readonly accessScope: ScheduledTaskAccessScope;
}

export function scheduledTaskScope(task: ScheduledTask): ScheduledTaskScope {
  return { kind: task.kind, channelId: task.channelId, accessScope: task.accessScope };
}

function matchesScope(task: ScheduledTask, scope: ScheduledTaskScope): boolean {
  return (
    task.kind === scope.kind &&
    task.channelId === scope.channelId &&
    task.accessScope === scope.accessScope
  );
}

export async function getScheduledTask(
  store: ScheduledTaskStore,
  scope: ScheduledTaskScope,
  taskId: string,
): Promise<ScheduledTask | undefined> {
  if (store.get) {
    const task = await store.get(taskId);
    return task !== undefined && matchesScope(task, scope) ? task : undefined;
  }
  return (await store.listForScope(scope.kind, scope.channelId, scope.accessScope)).find(
    (task) => task.id === taskId,
  );
}

/**
 * Why: Delivery ticks and worker results update the same records. Applying the
 * mutation to the latest stored task preserves fields written by the other path
 * instead of overwriting the whole record with a stale snapshot.
 */
export async function mutateScheduledTask(
  store: ScheduledTaskStore,
  scope: ScheduledTaskScope,
  taskId: string,
  mutate: ScheduledTaskMutation,
): Promise<ScheduledTask | null | undefined> {
  if (store.mutate) {
    return store.mutate(taskId, (current) =>
      matchesScope(current, scope) ? mutate(current) : undefined,
    );
  }
  const current = await getScheduledTask(store, scope, taskId);
  if (current === undefined) return undefined;
  const next = mutate(current);
  if (next === undefined) return undefined;
  if (next === null) {
    const deleted = await store.delete(scope.kind, scope.channelId, scope.accessScope, taskId);
    return deleted ? null : undefined;
  }
  await store.update(next);
  return next;
}
