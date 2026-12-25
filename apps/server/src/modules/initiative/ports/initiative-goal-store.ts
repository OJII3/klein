import type { AccessScope } from "@shared/kernel/access";

import type { InitiativeGoal } from "../domain/initiative-goal";

/**
 * Why: Returning `undefined` declines the change. The mutator runs against the
 * latest stored record so concurrent writers cannot silently drop fields.
 */
export type InitiativeGoalMutation = (current: InitiativeGoal) => InitiativeGoal | undefined;

export interface InitiativeGoalStore {
  create(goal: InitiativeGoal): Promise<void>;
  mutate(id: string, mutate: InitiativeGoalMutation): Promise<InitiativeGoal | undefined>;
  get(id: string): Promise<InitiativeGoal | undefined>;
  listAll(): Promise<readonly InitiativeGoal[]>;
  listForScope(channelId: string, accessScope: AccessScope): Promise<readonly InitiativeGoal[]>;
  findByWorkerId(workerId: string): Promise<InitiativeGoal | undefined>;
}
