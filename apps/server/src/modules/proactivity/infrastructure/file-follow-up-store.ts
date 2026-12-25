import type { AccessScope } from "@shared/kernel/access";
import { JsonRecordStore } from "@shared/io/json-file-store";

import { parseFollowUp, type FollowUp, type FollowUpWatcher } from "../domain/follow-up";
import type { FollowUpMutation, FollowUpStore } from "../ports/follow-up-store";

export class FileFollowUpStore implements FollowUpStore {
  private readonly records: JsonRecordStore<FollowUp>;

  constructor(directory: string) {
    this.records = new JsonRecordStore<FollowUp>({
      directory,
      parse: parseFollowUp,
      keyOf: (followUp) => followUp.id,
    });
  }

  async create(followUp: FollowUp): Promise<void> {
    await this.records.save(followUp);
  }

  async mutate(id: string, mutate: FollowUpMutation): Promise<FollowUp | undefined> {
    const result = await this.records.update(id, (current) =>
      current === undefined ? undefined : mutate(current),
    );
    return result.changed ? result.record : undefined;
  }

  async delete(id: string): Promise<boolean> {
    return this.records.delete(id);
  }

  async get(id: string): Promise<FollowUp | undefined> {
    return this.records.get(id);
  }

  async listForScope(channelId: string, accessScope: AccessScope): Promise<readonly FollowUp[]> {
    const followUps = await this.records.listAll();
    return followUps
      .filter(
        (followUp) => followUp.channelId === channelId && followUp.accessScope === accessScope,
      )
      .toSorted(compareFollowUps);
  }

  async listAll(): Promise<readonly FollowUp[]> {
    return (await this.records.listAll()).toSorted(compareFollowUps);
  }

  async listByWatcher(kind: FollowUpWatcher["kind"], id: string): Promise<readonly FollowUp[]> {
    const followUps = await this.records.listAll();
    return followUps
      .filter((followUp) => followUp.watcher.kind === kind && followUp.watcher.id === id)
      .toSorted(compareFollowUps);
  }
}

function compareFollowUps(left: FollowUp, right: FollowUp): number {
  return left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);
}
