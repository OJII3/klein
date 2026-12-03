import type { ProactiveCheckInState } from "../domain/proactive-check-in-state";

export interface ProactiveCheckInStateStore {
  load(): Promise<ProactiveCheckInState>;
  save(state: ProactiveCheckInState): Promise<void>;
}
