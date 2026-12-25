import type { AccessScope } from "@shared/kernel/access";
import { JsonRecordStore } from "@shared/io/json-file-store";

import { parseInitiativeGoal, type InitiativeGoal } from "../domain/initiative-goal";
import type { InitiativeGoalMutation, InitiativeGoalStore } from "../ports/initiative-goal-store";

export class FileInitiativeGoalStore implements InitiativeGoalStore {
  private readonly records: JsonRecordStore<InitiativeGoal>;

  constructor(directory: string) {
    this.records = new JsonRecordStore<InitiativeGoal>({
      directory,
      parse: parseInitiativeGoal,
      keyOf: (goal) => goal.id,
    });
  }

  async create(goal: InitiativeGoal): Promise<void> {
    await this.records.save(goal);
  }

  async mutate(id: string, mutate: InitiativeGoalMutation): Promise<InitiativeGoal | undefined> {
    const result = await this.records.update(id, (current) =>
      current === undefined ? undefined : mutate(current),
    );
    return result.changed ? result.record : undefined;
  }

  async get(id: string): Promise<InitiativeGoal | undefined> {
    return this.records.get(id);
  }

  async listAll(): Promise<readonly InitiativeGoal[]> {
    return (await this.records.listAll()).toSorted(compareGoals);
  }

  async listForScope(
    channelId: string,
    accessScope: AccessScope,
  ): Promise<readonly InitiativeGoal[]> {
    const goals = await this.records.listAll();
    return goals
      .filter((goal) => goal.channelId === channelId && goal.accessScope === accessScope)
      .toSorted(compareGoals);
  }

  async findByWorkerId(workerId: string): Promise<InitiativeGoal | undefined> {
    const goals = await this.records.listAll();
    return goals.find((goal) => goal.workerId === workerId);
  }
}

function compareGoals(left: InitiativeGoal, right: InitiativeGoal): number {
  return left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);
}
