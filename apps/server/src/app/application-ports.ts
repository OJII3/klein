import type { DiscordConversationKey } from "@shared/kernel/discord-conversation-key";
import type { WorkerResult } from "@shared/contracts/worker-control";
import type { AccessScope } from "@shared/kernel/access";
import type { DiscordJsService } from "@modules/discord/infrastructure/discord-js-service";
import type { ClosedWorker } from "@application/worker/worker-agent-coordinator";

export type DiscordToolPort = Pick<
  DiscordJsService,
  "readMessage" | "getChannelLocation" | "readUserProfile" | "requestSecret" | "requestAuth"
>;

export type DiscordServicePort = DiscordToolPort & {
  readonly selfUserId: string | undefined;
};

export interface WorkerOutcomePort {
  deliverWorkerResult(
    conversationKey: DiscordConversationKey,
    accessScope: AccessScope,
    result: WorkerResult,
  ): Promise<void>;
  releaseWorkerSchedules(worker: ClosedWorker): Promise<void>;
}

export interface DeferredValue<T> {
  readonly promise: Promise<T>;
  /**
   * Why: Returns undefined until resolved so optional lookups during composition
   * stay safe; code that requires the value awaits `promise` or calls `assertResolved`.
   */
  peek(): T | undefined;
  resolve(value: T): void;
  assertResolved(context?: string): void;
}

export interface DeferredValueOptions {
  readonly name?: string;
  readonly timeoutMs?: number;
}

const DEFAULT_DEFERRED_TIMEOUT_MS = 30_000;

/**
 * Why: composition order can make one service depend on a service constructed later;
 * awaiting the deferred value replaces a late reference that would throw on an unset read.
 * Security: an unresolved await rejects after a timeout instead of hanging a request.
 * Why: the timeout races each await instead of rejecting the shared promise, so a value
 * resolved after the timeout still serves later awaits.
 */
export function createDeferredValue<T>(options: DeferredValueOptions = {}): DeferredValue<T> {
  const name = options.name ?? "value";
  const timeoutMs = options.timeoutMs ?? DEFAULT_DEFERRED_TIMEOUT_MS;
  let resolved: { readonly value: T } | undefined;
  const waiters = new Set<{
    readonly resolve: (value: T) => void;
    timer?: ReturnType<typeof setTimeout>;
  }>();
  const waitForValue = (): Promise<T> => {
    if (resolved !== undefined) return Promise.resolve(resolved.value);
    const wait = new Promise<T>((resolve, reject) => {
      const waiter: {
        readonly resolve: (value: T) => void;
        timer?: ReturnType<typeof setTimeout>;
      } = { resolve };
      if (timeoutMs > 0) {
        const timer = setTimeout(() => {
          waiters.delete(waiter);
          reject(
            new Error(
              `Deferred ${name} was used before it was resolved (waited ${timeoutMs} ms). Resolve it during composition or fix the startup order.`,
            ),
          );
        }, timeoutMs);
        timer.unref?.();
        waiter.timer = timer;
      }
      waiters.add(waiter);
    });
    // Why: a timeout must not become an unhandled rejection when nobody awaits the promise.
    wait.catch(() => undefined);
    return wait;
  };
  return {
    get promise() {
      return waitForValue();
    },
    peek: () => resolved?.value,
    resolve(next) {
      if (resolved !== undefined) throw new Error(`Deferred ${name} was resolved twice`);
      resolved = { value: next };
      for (const waiter of waiters) {
        if (waiter.timer !== undefined) clearTimeout(waiter.timer);
        waiter.resolve(next);
      }
      waiters.clear();
    },
    assertResolved(context) {
      if (resolved === undefined) {
        throw new Error(
          `Deferred ${name} was not resolved${context === undefined ? "" : ` before ${context}`}. Resolve it during composition.`,
        );
      }
    },
  };
}

export function createDeferredDiscordToolPort(
  service: DeferredValue<DiscordServicePort>,
): DiscordToolPort {
  return {
    async readMessage(...args) {
      return (await service.promise).readMessage(...args);
    },
    async getChannelLocation(...args) {
      return (await service.promise).getChannelLocation(...args);
    },
    async readUserProfile(...args) {
      return (await service.promise).readUserProfile(...args);
    },
    async requestSecret(...args) {
      return (await service.promise).requestSecret(...args);
    },
    async requestAuth(...args) {
      return (await service.promise).requestAuth(...args);
    },
  };
}

export function createDeferredWorkerOutcomes(
  agent: DeferredValue<WorkerOutcomePort>,
): WorkerOutcomePort {
  return {
    deliverWorkerResult: async (conversationKey, accessScope, result) =>
      (await agent.promise).deliverWorkerResult(conversationKey, accessScope, result),
    releaseWorkerSchedules: async (worker) => (await agent.promise).releaseWorkerSchedules(worker),
  };
}
