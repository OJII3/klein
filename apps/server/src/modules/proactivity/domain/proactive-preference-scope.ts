import type { ProactivePreferenceTarget } from "@shared/model/proactivity/proactive-preferences";
import { accessScopeUserId } from "@shared/model/access";

import { ProactivePreferenceError } from "./proactive-preference";

export type { ProactivePreferenceTarget };

export function proactivePreferenceKey(target: ProactivePreferenceTarget): string {
  if (target.accessScope === "public") {
    return `channel-${encodeURIComponent(target.channelId)}`;
  }
  const userId = accessScopeUserId(target.accessScope);
  if (userId === undefined) {
    throw new ProactivePreferenceError("invalid_preference_target", target.accessScope);
  }
  return `user-${encodeURIComponent(userId)}`;
}
