import type {
  ProactivePreferences,
  ProactivePreferenceTarget,
} from "@shared/contracts/proactive-preferences";

export interface InitiativePreferenceReader {
  read(target: ProactivePreferenceTarget): Promise<ProactivePreferences>;
}
