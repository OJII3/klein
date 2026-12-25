import type { WorkerResult, WorkerScope, WorkerStatus } from "@shared/contracts/worker-control";
import { parseAccessScope } from "@shared/kernel/access";
import { isDiscordConversationKey } from "@shared/contracts/discord-conversation-key";
import { JsonRecordStore } from "@shared/io/json-file-store";
import { isRecord } from "@shared/kernel/type-guards";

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
export class FileWorkerStore implements WorkerStore {
  private readonly records: JsonRecordStore<StoredWorker>;

  constructor(directory: string) {
    this.records = new JsonRecordStore<StoredWorker>({
      directory,
      parse: parseStoredWorker,
      keyOf: (worker) => worker.id,
    });
  }

  async list(): Promise<readonly StoredWorker[]> {
    return this.records.listAll();
  }

  async save(worker: StoredWorker): Promise<void> {
    await this.records.save(worker);
  }

  async delete(id: string): Promise<void> {
    await this.records.delete(id);
  }
}

function parseStoredWorker(value: unknown): StoredWorker {
  if (!isStoredWorker(value)) throw new Error("Invalid worker record");
  return value;
}

function isStoredWorker(value: unknown): value is StoredWorker {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    value.id.length > 0 &&
    isDiscordConversationKey(value.conversationKey) &&
    parseAccessScope(value.accessScope) !== undefined &&
    typeof value.ownerFeaturesAllowed === "boolean" &&
    typeof value.prompt === "string" &&
    (value.status === "running" ||
      value.status === "idle" ||
      value.status === "failed" ||
      value.status === "interrupted") &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    typeof value.closeAfterResult === "boolean" &&
    (value.lastResult === undefined || isWorkerResult(value.lastResult)) &&
    (value.resultDeliveredAt === undefined || isTimestamp(value.resultDeliveredAt))
  );
}

function isWorkerResult(value: unknown): value is WorkerResult {
  if (!isRecord(value)) return false;
  return (
    typeof value.workerId === "string" &&
    (value.resultId === undefined ||
      (typeof value.resultId === "string" && value.resultId.length > 0)) &&
    (value.ownerFeaturesAllowed === undefined || typeof value.ownerFeaturesAllowed === "boolean") &&
    (value.status === "completed" || value.status === "failed") &&
    typeof value.text === "string" &&
    (value.error === undefined || typeof value.error === "string")
  );
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}
