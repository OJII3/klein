import { resolve } from "node:path";

const pathLocks = new Map<string, Promise<void>>();

/**
 * Why: Read-modify-write updates to one file must not interleave across store
 * instances in this process. Without the lock, two updates can read the same
 * version and the later write silently drops the earlier change. The lock is
 * in-process only: a single Klein process owns the state directory, so no
 * cross-process lock is provided.
 */
export function withPathLock<T>(path: string, operation: () => Promise<T>): Promise<T> {
  const key = resolve(path);
  const previous = pathLocks.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(operation);
  const settled = current.then(
    () => undefined,
    () => undefined,
  );
  pathLocks.set(key, settled);
  void settled.finally(() => {
    if (pathLocks.get(key) === settled) pathLocks.delete(key);
  });
  return current;
}
