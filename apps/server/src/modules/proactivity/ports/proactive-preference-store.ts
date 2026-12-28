import type { ProactivePreferenceChange } from "../domain/proactive-preference";
import type { ProactivePreferences } from "@shared/model/proactivity/proactive-preferences";
import type { ProactivePreferenceTarget } from "../domain/proactive-preference-scope";

export interface StoredProactivePreferences {
  readonly key: string;
  readonly preferences: ProactivePreferences;
}

export interface ProactivePreferenceStore {
  read(target: ProactivePreferenceTarget): Promise<ProactivePreferences>;
  list(): Promise<readonly StoredProactivePreferences[]>;
  update(
    target: ProactivePreferenceTarget,
    change: ProactivePreferenceChange,
  ): Promise<ProactivePreferences>;
}
