import type {
  ProactivePreferences,
  ProactivePreferenceTarget,
} from "@shared/model/proactivity/proactive-preferences";

export interface InitiativePreferenceReader {
  read(target: ProactivePreferenceTarget): Promise<ProactivePreferences>;
}
