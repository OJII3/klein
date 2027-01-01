import type { WorkerResult, WorkerScope, WorkerStatus } from "../domain/worker";

/** Why: The worker metadata that outlives the process. The Pi session itself lives in `sessions/worker/`. */
export interface StoredWorker extends WorkerScope {
  readonly id: string;
  readonly prompt: string;
  readonly status: WorkerStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly closeAfterResult: boolean;
  readonly lastResult?: WorkerResult;
  readonly resultDeliveredAt?: string;
}

export interface WorkerStore {
  list(): Promise<readonly StoredWorker[]>;
  save(worker: StoredWorker): Promise<void>;
  delete(id: string): Promise<void>;
}
