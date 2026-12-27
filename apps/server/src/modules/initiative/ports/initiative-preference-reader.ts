import type {
  ProactivePreferences,
  ProactivePreferenceTarget,
} from "@modules/proactivity/domain/proactive-preferences";

export interface InitiativePreferenceReader {
  read(target: ProactivePreferenceTarget): Promise<ProactivePreferences>;
}
