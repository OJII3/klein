import type { ScheduledTaskAccessScope } from "../domain/scheduled-task";
import type { ScheduledTaskStore } from "../ports/scheduled-task-store";

export interface WatchOwnershipScope {
  readonly channelId: string;
  readonly accessScope: ScheduledTaskAccessScope;
}

export async function hasOwnedWatch(
  store: ScheduledTaskStore,
  scope: WatchOwnershipScope,
  workerId: string,
): Promise<boolean> {
  const watches = await store.listForScope("watch", scope.channelId, scope.accessScope);
  return watches.some((watch) => watch.ownerWorkerId === workerId);
}

export async function releaseWatchesOwnedByWorker(
  store: ScheduledTaskStore,
  scope: WatchOwnershipScope,
  workerId: string,
): Promise<void> {
  const watches = await store.listForScope("watch", scope.channelId, scope.accessScope);
  for (const watch of watches) {
    if (watch.ownerWorkerId !== workerId) continue;
    const { ownerWorkerId: _ownerWorkerId, ...rest } = watch;
    await store.update(rest);
  }
}
