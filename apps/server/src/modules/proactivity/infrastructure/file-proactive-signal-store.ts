import type { AccessScope } from "@shared/model/access";
import { JsonRecordStore } from "@shared/io/json-file-store";

import { describeDeliveryMode } from "../domain/proactive-delivery-mode";
import type { ProactiveDeliveryMode } from "@shared/model/proactivity/proactive-preferences";
import { parseProactiveSignal } from "../domain/proactive-signal";
import type { ProactiveSignal } from "@shared/model/proactivity/proactive-signal";
import type {
  ProactiveSignalMutation,
  ProactiveSignalStore,
} from "../ports/proactive-signal-store";

export class FileProactiveSignalStore implements ProactiveSignalStore {
  private readonly records: JsonRecordStore<ProactiveSignal>;

  constructor(directory: string) {
    this.records = new JsonRecordStore<ProactiveSignal>({
      directory,
      parse: parseProactiveSignal,
      keyOf: (signal) => signal.id,
    });
  }

  async create(signal: ProactiveSignal): Promise<void> {
    await this.records.save(signal);
  }

  async mutate(id: string, mutate: ProactiveSignalMutation): Promise<ProactiveSignal | undefined> {
    const result = await this.records.update(id, (current) =>
      current === undefined ? undefined : mutate(current),
    );
    return result.changed ? result.record : undefined;
  }

  async get(id: string): Promise<ProactiveSignal | undefined> {
    return this.records.get(id);
  }

  async findActiveByDedupeKey(dedupeKey: string): Promise<ProactiveSignal | undefined> {
    const signals = await this.records.listAll();
    return signals
      .filter((signal) => signal.dedupeKey === dedupeKey && signal.status !== "expired")
      .toSorted(compareSignals)
      .at(-1);
  }

  async listQueued(
    channelId: string,
    accessScope: AccessScope,
    mode?: ProactiveDeliveryMode,
  ): Promise<readonly ProactiveSignal[]> {
    const signals = await this.records.listAll();
    return signals
      .filter(
        (signal) =>
          signal.status === "queued" &&
          signal.channelId === channelId &&
          signal.accessScope === accessScope &&
          (mode === undefined || signal.delivery?.mode === mode),
      )
      .toSorted(compareSignals);
  }

  async listAll(): Promise<readonly ProactiveSignal[]> {
    return (await this.records.listAll()).toSorted(compareSignals);
  }

  async listAllQueued(): Promise<readonly ProactiveSignal[]> {
    const signals = await this.records.listAll();
    return signals.filter((signal) => signal.status === "queued").toSorted(compareSignals);
  }

  async countSurfacedSince(
    channelId: string,
    accessScope: AccessScope,
    since: string,
  ): Promise<number> {
    const sinceTime = Date.parse(since);
    if (!Number.isFinite(sinceTime)) throw new TypeError("Invalid aggregation start time.");
    const signals = await this.records.listAll();
    return signals.filter(
      (signal) =>
        signal.channelId === channelId &&
        signal.accessScope === accessScope &&
        signal.delivery !== undefined &&
        !describeDeliveryMode(signal.delivery.mode).silent &&
        signal.delivery.surfacedAt !== undefined &&
        Date.parse(signal.delivery.surfacedAt) >= sinceTime,
    ).length;
  }
}

function compareSignals(left: ProactiveSignal, right: ProactiveSignal): number {
  return left.observedAt.localeCompare(right.observedAt) || left.id.localeCompare(right.id);
}
