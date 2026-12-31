import type { InitiativeGoalStore } from "@modules/initiative";
import type {
  FollowUpStore,
  ProactivePreferenceStore,
  ProactiveSignalStore,
} from "@modules/proactivity";

export interface ProactivityStoreReaderOptions {
  readonly preferenceStore: ProactivePreferenceStore;
  readonly followUpStore: FollowUpStore;
  readonly signalStore: ProactiveSignalStore;
  readonly goalStore?: Pick<InitiativeGoalStore, "listAll">;
  readonly signalLimit?: number;
}
