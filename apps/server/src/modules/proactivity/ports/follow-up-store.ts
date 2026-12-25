import type { AccessScope } from "@shared/kernel/access";

import type { FollowUp, FollowUpWatcher } from "../domain/follow-up";

/**
 * Why: Returning `undefined` declines the change. The mutator runs against the
 * latest stored record so concurrent writers cannot silently drop fields.
 */
export type FollowUpMutation = (current: FollowUp) => FollowUp | undefined;

export interface FollowUpStore {
  create(followUp: FollowUp): Promise<void>;
  mutate(id: string, mutate: FollowUpMutation): Promise<FollowUp | undefined>;
  delete(id: string): Promise<boolean>;
  get(id: string): Promise<FollowUp | undefined>;
  listForScope(channelId: string, accessScope: AccessScope): Promise<readonly FollowUp[]>;
  listAll(): Promise<readonly FollowUp[]>;
  listByWatcher(kind: FollowUpWatcher["kind"], id: string): Promise<readonly FollowUp[]>;
}
