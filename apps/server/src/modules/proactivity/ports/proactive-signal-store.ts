import type { AccessScope } from "@shared/kernel/access";

import type { ProactiveDeliveryMode } from "@shared/contracts/proactive-preferences";
import type { ProactiveSignal } from "@shared/contracts/proactive-signal";

/**
 * Why: Returning `undefined` declines the change. The mutator runs against the
 * latest stored record so concurrent writers cannot silently drop fields.
 */
export type ProactiveSignalMutation = (current: ProactiveSignal) => ProactiveSignal | undefined;

export interface ProactiveSignalStore {
  create(signal: ProactiveSignal): Promise<void>;
  mutate(id: string, mutate: ProactiveSignalMutation): Promise<ProactiveSignal | undefined>;
  get(id: string): Promise<ProactiveSignal | undefined>;
  findActiveByDedupeKey(dedupeKey: string): Promise<ProactiveSignal | undefined>;
  listQueued(
    channelId: string,
    accessScope: AccessScope,
    mode?: ProactiveDeliveryMode,
  ): Promise<readonly ProactiveSignal[]>;
  listAll(): Promise<readonly ProactiveSignal[]>;
  listAllQueued(): Promise<readonly ProactiveSignal[]>;
  countSurfacedSince(channelId: string, accessScope: AccessScope, since: string): Promise<number>;
}
