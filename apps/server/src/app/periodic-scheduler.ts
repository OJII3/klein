export interface PeriodicJob {
  readonly name: string;
  readonly intervalMs: number;
  readonly run: () => void | Promise<void>;
  readonly runOnStart?: boolean;
}

export type PeriodicTimerHandle = ReturnType<typeof setInterval> | number;

export interface PeriodicTimers {
  setInterval(callback: () => void, intervalMs: number): PeriodicTimerHandle;
  clearInterval(handle: PeriodicTimerHandle): void;
}

export interface PeriodicSchedulerOptions {
  readonly onError: (jobName: string, error: unknown) => void;
  readonly timers?: PeriodicTimers;
}

const defaultTimers: PeriodicTimers = {
  setInterval: (callback, intervalMs) => setInterval(callback, intervalMs),
  clearInterval: (handle) => clearInterval(handle),
};

export class PeriodicScheduler {
  readonly #jobs = new Map<string, PeriodicJob>();
  readonly #timers = new Map<string, PeriodicTimerHandle>();
  readonly #onError: (jobName: string, error: unknown) => void;
  readonly #timersProvider: PeriodicTimers;
  #started = false;

  constructor(options: PeriodicSchedulerOptions) {
    this.#onError = options.onError;
    this.#timersProvider = options.timers ?? defaultTimers;
  }

  register(job: PeriodicJob): void {
    if (!Number.isFinite(job.intervalMs) || job.intervalMs <= 0) {
      throw new RangeError(`Periodic job "${job.name}" must have a positive interval`);
    }
    if (this.#jobs.has(job.name)) {
      throw new Error(`Periodic job "${job.name}" is already registered`);
    }
    if (this.#started) {
      throw new Error("Cannot register a periodic job after the scheduler has started");
    }
    this.#jobs.set(job.name, job);
  }

  start(): void {
    if (this.#started) {
      throw new Error("Periodic scheduler has already started");
    }
    this.#started = true;

    for (const job of this.#jobs.values()) {
      if (job.runOnStart === true) this.#invoke(job);
      const handle = this.#timersProvider.setInterval(() => this.#invoke(job), job.intervalMs);
      this.#timers.set(job.name, handle);
    }
  }

  stop(): void {
    for (const handle of this.#timers.values()) {
      this.#timersProvider.clearInterval(handle);
    }
    this.#timers.clear();
    this.#started = false;
  }

  #invoke(job: PeriodicJob): void {
    try {
      void Promise.resolve(job.run()).catch((error: unknown) => {
        this.#onError(job.name, error);
      });
    } catch (error) {
      this.#onError(job.name, error);
    }
  }
}
